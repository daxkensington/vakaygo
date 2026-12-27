-- Every existing price starts unconfirmed. No business is opted in by a data import.
ALTER TABLE listings ADD COLUMN price_version uuid NOT NULL DEFAULT gen_random_uuid();
--> statement-breakpoint
ALTER TABLE bookings ADD COLUMN price_confirmation_id uuid;
--> statement-breakpoint
CREATE TABLE listing_price_confirmations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 listing_id uuid NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
 operator_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 version uuid NOT NULL,
 price_amount numeric(10,2) NOT NULL CHECK (price_amount > 0),
 price_unit varchar(32) NOT NULL,
 price_currency varchar(8) NOT NULL,
 listing_type varchar(32) NOT NULL,
 overrides json NOT NULL,
 confirmed_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL,
 CHECK (expires_at = confirmed_at + interval '2160 hours')
);
--> statement-breakpoint
CREATE INDEX listing_price_confirmations_lookup ON listing_price_confirmations(listing_id,operator_id,confirmed_at DESC);
--> statement-breakpoint
-- Never restore an old approval by changing a value back. Ordinary content,
-- availability and capacity edits must not reset a business's confirmed rates.
CREATE FUNCTION vakaygo_rotate_price_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 NEW.price_version := gen_random_uuid();
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER listing_price_edited BEFORE UPDATE ON listings FOR EACH ROW
 WHEN ((NEW.price_amount, NEW.price_currency, NEW.price_unit, NEW.operator_id, NEW.type)
   IS DISTINCT FROM (OLD.price_amount, OLD.price_currency, OLD.price_unit, OLD.operator_id, OLD.type))
 EXECUTE FUNCTION vakaygo_rotate_price_version();
--> statement-breakpoint
-- availability_booking_lock already locks both listing rows in order.
CREATE FUNCTION vakaygo_calendar_price_edited() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND (NEW.listing_id, NEW.date, NEW.price_override)
     IS NOT DISTINCT FROM (OLD.listing_id, OLD.date, OLD.price_override) THEN RETURN NULL; END IF;
 IF TG_OP<>'INSERT' AND OLD.price_override IS NOT NULL THEN
   UPDATE listings SET price_version=gen_random_uuid() WHERE id=OLD.listing_id;
 END IF;
 IF TG_OP<>'DELETE' AND NEW.price_override IS NOT NULL
     AND (TG_OP='INSERT' OR OLD.price_override IS NULL OR OLD.listing_id<>NEW.listing_id) THEN
   UPDATE listings SET price_version=gen_random_uuid() WHERE id=NEW.listing_id;
 END IF;
 RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER calendar_price_edited AFTER INSERT OR UPDATE OR DELETE ON availability
 FOR EACH ROW EXECUTE FUNCTION vakaygo_calendar_price_edited();
--> statement-breakpoint
CREATE FUNCTION vakaygo_price_overrides(p_listing_id uuid) RETURNS json LANGUAGE sql STABLE AS $$
 SELECT coalesce(json_agg(json_build_object('date',to_char(a.date,'YYYY-MM-DD'),'price',a.price_override::text)
   ORDER BY a.date), '[]'::json)
 FROM availability a JOIN listings l ON l.id=a.listing_id JOIN islands i ON i.id=l.island_id
 WHERE a.listing_id=p_listing_id AND a.price_override IS NOT NULL
   AND a.date::date >= (now() AT TIME ZONE coalesce(i.timezone,'UTC'))::date
$$;
--> statement-breakpoint
CREATE FUNCTION vakaygo_listing_price_current(p_listing_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM listing_price_confirmations c JOIN listings l ON l.id=c.listing_id
   WHERE c.listing_id=p_listing_id AND c.operator_id=l.operator_id AND c.version=l.price_version
   AND c.confirmed_at<=now() AND c.expires_at>now())
$$;
--> statement-breakpoint
-- Keep the pre-price eligibility test available for reminders and price requests.
CREATE FUNCTION vakaygo_listing_ready_except_price(p_listing_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM listings l JOIN listing_onboarding n ON n.listing_id=l.id
 WHERE l.id=p_listing_id AND l.status='active' AND n.activated_at IS NOT NULL
 AND EXISTS(SELECT 1 FROM feature_flags WHERE key='booking_launch_enabled' AND enabled=true)
 AND vakaygo_onboarding_complete(l.id))
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION vakaygo_listing_bookable(p_listing_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN vakaygo_listing_price_current(p_listing_id)
   THEN vakaygo_listing_ready_except_price(p_listing_id) ELSE false END
$$;
--> statement-breakpoint
-- The caller supplies only the authenticated owner and the version they reviewed.
-- Read amounts from the locked row and store the exact calendar shown to them.
CREATE FUNCTION vakaygo_confirm_listing_price(p_listing uuid,p_owner uuid,p_version uuid)
 RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE l listings%ROWTYPE; receipt uuid; approved_at timestamptz;
BEGIN
 SELECT * INTO l FROM listings WHERE id=p_listing AND operator_id=p_owner FOR UPDATE;
 IF NOT FOUND OR p_version IS DISTINCT FROM l.price_version
   OR NOT coalesce(l.price_amount>0 AND l.price_currency ~ '^[A-Z]{3}$'
     AND l.price_unit IN ('night','person','group','hour','day','trip','vehicle','event','session','meal','entry','ticket'),false)
   OR NOT EXISTS(SELECT 1 FROM users WHERE id=p_owner AND email_verified AND role IN ('operator','admin'))
 THEN RETURN NULL; END IF;
 SELECT id INTO receipt FROM listing_price_confirmations WHERE listing_id=p_listing AND operator_id=p_owner
   AND version=p_version AND confirmed_at<=now() AND expires_at>now() ORDER BY confirmed_at DESC LIMIT 1;
 IF FOUND THEN RETURN receipt; END IF;
 approved_at:=now();
 INSERT INTO listing_price_confirmations(listing_id,operator_id,version,price_amount,price_unit,price_currency,
   listing_type,overrides,confirmed_at,expires_at)
 VALUES(l.id,p_owner,l.price_version,l.price_amount,l.price_unit,l.price_currency,
   l.type,vakaygo_price_overrides(p_listing),approved_at,approved_at+interval '2160 hours')
 RETURNING id INTO receipt;
 RETURN receipt;
END $$;
--> statement-breakpoint
-- A pending checkout cannot silently inherit confirmation of a different price.
CREATE FUNCTION vakaygo_booking_price_current(p_booking_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM bookings b JOIN listings l ON l.id=b.listing_id AND l.operator_id=b.operator_id
 JOIN listing_price_confirmations c ON c.id=b.price_confirmation_id AND c.listing_id=l.id AND c.operator_id=l.operator_id
 WHERE b.id=p_booking_id AND c.version=l.price_version AND c.confirmed_at<=now() AND c.expires_at>now())
$$;
--> statement-breakpoint
CREATE FUNCTION vakaygo_booking_price_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 -- Runs after booking_00_onboarding_guard locks the listing and checks current eligibility.
 IF TG_OP='INSERT' THEN
   SELECT c.id INTO NEW.price_confirmation_id FROM listing_price_confirmations c
   JOIN listings l ON l.id=c.listing_id AND l.price_version=c.version AND l.operator_id=c.operator_id
   WHERE c.listing_id=NEW.listing_id AND c.confirmed_at<=now() AND c.expires_at>now()
   ORDER BY c.confirmed_at DESC LIMIT 1;
   IF NOT FOUND THEN RAISE EXCEPTION 'VG_BOOKING:Price confirmation required'; END IF;
 ELSIF NEW.price_confirmation_id IS DISTINCT FROM OLD.price_confirmation_id
   OR (OLD.status IN ('pending','requested') AND
     ((NEW.status='confirmed' AND OLD.status<>NEW.status) OR (NEW.paid_at IS NOT NULL AND OLD.paid_at IS NULL)
       OR (NEW.checkout_session_id IS NOT NULL AND NEW.checkout_session_id IS DISTINCT FROM OLD.checkout_session_id)
       OR (NEW.payment_id IS NOT NULL AND NEW.payment_id IS DISTINCT FROM OLD.payment_id)
       OR (NEW.recovery_email_sent_at IS NOT NULL AND OLD.recovery_email_sent_at IS NULL))
     AND NOT vakaygo_booking_price_current(OLD.id))
 THEN RAISE EXCEPTION 'VG_BOOKING:This price changed. Please start a new booking.';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER booking_01_price_guard BEFORE INSERT OR UPDATE ON bookings FOR EACH ROW
 EXECUTE FUNCTION vakaygo_booking_price_guard();
