\set ON_ERROR_STOP on
INSERT INTO islands(id,slug,name,country,timezone) VALUES(900001,'audit-island','Audit island','Grenada','America/Grenada');
INSERT INTO users(id,email,role,email_verified) VALUES('10000000-0000-4000-8000-000000000001','audit-operator@example.invalid','operator',true),('10000000-0000-4000-8000-000000000002','audit-traveler@example.invalid','traveler',true);
INSERT INTO listings(id,operator_id,island_id,type,title,slug,status,price_amount,price_currency,price_unit,max_guests,cancellation_policy)
 VALUES('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001',900001,'tour','Audit tour','audit-tour','active',65,'USD','person',2,'moderate');
INSERT INTO availability(listing_id,date,spots,is_blocked) VALUES('20000000-0000-4000-8000-000000000001','2099-12-01',2,true);
-- Synthetic positive evidence for inventory/refund tests; never use this fixture to onboard a real company.
INSERT INTO availability(listing_id,date,spots,spots_remaining,is_blocked)
 SELECT '20000000-0000-4000-8000-000000000001',d,2,2,false FROM generate_series(date '2099-12-02',date '2099-12-31',interval '1 day') d;
INSERT INTO users(id,email,role) VALUES('10000000-0000-4000-8000-000000000003','audit-unclaimed@vakaygo.com','operator');
INSERT INTO listing_trusted_contacts(listing_id,original_operator_id,phone,source,source_reference)
 VALUES('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000003','+14735550100','google-places','synthetic-independent-source');
INSERT INTO listing_claims(id,listing_id,operator_id,status,contact_name,contact_phone)
 VALUES('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','approved','Synthetic operator','+14735550100');
INSERT INTO listing_claim_verifications(id,listing_id,operator_id,claim_id,target_phone,service_sid,provider_account_id,provider_verification_id,status,provider_approved_at,verified_at)
 VALUES('40000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','+14735550100','VA_sql_fixture','AC_sql_fixture','VE_sql_fixture','verified',now(),now());
UPDATE booking_provider_config SET environment='test',platform_account_id='acct_sqlplatform',allowed_countries='["CA"]'::json WHERE id=true;
UPDATE feature_flags SET enabled=true WHERE key='booking_launch_enabled';
INSERT INTO listing_onboarding(listing_id,operator_id,verified_claim_id,business_legal_name,business_country,business_address,representative_name,authority_accepted_at,terms_version,terms_accepted_at,stripe_account_id,provider_environment,platform_account_id,provider_country,charges_enabled,payouts_enabled,details_submitted,card_payments_active,transfers_active,provider_checked_at,activated_at)
 VALUES('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','Synthetic company','CA','Synthetic address for database tests','Synthetic representative',now(),'2026-10-27',now(),'acct_sqloperator','test','acct_sqlplatform','CA',true,true,true,true,true,now(),now());

SELECT vakaygo_confirm_listing_price(id,operator_id,price_version) FROM listings WHERE id='20000000-0000-4000-8000-000000000001';
CREATE FUNCTION audit_book(n text, d date, guests integer DEFAULT 1) RETURNS void LANGUAGE sql AS $$
 INSERT INTO bookings(booking_number,traveler_id,operator_id,listing_id,start_date,guest_count,subtotal,service_fee,total_amount,currency,payment_method)
 VALUES(n,'10000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',d,guests,65*guests,6.5*guests,71.5*guests,'USD','card');
$$;
DO $$ BEGIN
 BEGIN PERFORM audit_book('blocked','2099-12-01'); RAISE EXCEPTION 'Expected blocked rejection'; EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'VG_BOOKING:%available%' THEN RAISE; END IF; END;
 BEGIN PERFORM audit_book('zero','2099-12-02',0); RAISE EXCEPTION 'Expected guest rejection'; EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'VG_BOOKING:%available%' THEN RAISE; END IF; END;
 PERFORM audit_book('hold','2099-12-02',2);
 BEGIN PERFORM audit_book('oversold','2099-12-02'); RAISE EXCEPTION 'Expected capacity rejection'; EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'VG_BOOKING:%availabl%' THEN RAISE; END IF; END;
 IF (SELECT count(*) FROM booking_mail_outbox o JOIN bookings b ON b.id=o.booking_id WHERE b.booking_number='hold')<>2 THEN RAISE EXCEPTION 'Creation must atomically queue traveler and operator mail'; END IF;
 UPDATE listings SET cancellation_policy='strict' WHERE slug='audit-tour';
 IF (SELECT cancellation_policy_snapshot FROM bookings WHERE booking_number='hold')<>'moderate' THEN RAISE EXCEPTION 'Booking policy changed after listing edit'; END IF;
 UPDATE bookings SET payment_id='pi_sql_original' WHERE booking_number='hold';
 UPDATE bookings SET status='cancelled' WHERE booking_number='hold';
 PERFORM audit_book('released','2099-12-02');
END $$;
-- One seat for the independent concurrent-reservation check.
UPDATE availability SET spots=1,spots_remaining=1 WHERE listing_id='20000000-0000-4000-8000-000000000001' AND date='2099-12-03';

-- Requests do not reserve inventory, but accepting one must reserve it atomically.
INSERT INTO bookings(booking_number,traveler_id,operator_id,listing_id,status,start_date,guest_count,subtotal,total_amount)
 SELECT n,'10000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','requested','2099-12-04',2,999,999
 FROM unnest(ARRAY['request-one','request-two']) n;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM bookings WHERE booking_number LIKE 'request-%' AND (total_amount<>0 OR payment_method<>'none')) THEN RAISE EXCEPTION 'Requests must not charge'; END IF;
 UPDATE bookings SET status='confirmed' WHERE booking_number='request-one';
 BEGIN UPDATE bookings SET status='confirmed' WHERE booking_number='request-two'; RAISE EXCEPTION 'Expected request confirmation capacity rejection'; EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'VG_BOOKING:%availabl%' THEN RAISE; END IF; END;
END $$;

-- Public fixture for rendered listing and keyboard-gallery checks.
UPDATE islands SET is_active=true WHERE id=900001;
INSERT INTO media(listing_id,url,alt,sort_order,is_primary) VALUES
 ('20000000-0000-4000-8000-000000000001','/images/sections/value-local.jpg','Audit photo one',0,true),
 ('20000000-0000-4000-8000-000000000001','/images/sections/value-travel.jpg','Audit photo two',1,false),
 ('20000000-0000-4000-8000-000000000001','/images/sections/value-explore.jpg','Audit photo three',2,false);

-- Rejected payments retain independent identities and cannot corrupt a booking's paid charge.
DO $$
DECLARE target_booking uuid;
BEGIN
 SELECT id INTO target_booking FROM bookings WHERE booking_number='hold';
 UPDATE bookings SET payment_id='pi_sql_original' WHERE id=target_booking;
 INSERT INTO rejected_payment_refunds(booking_id,checkout_session_id,payment_id,amount_cents,currency,refund_id,refund_status)
 VALUES(target_booking,'cs_sql_extra','pi_sql_extra',7150,'USD','re_sql_extra','pending');
 BEGIN
  INSERT INTO rejected_payment_refunds(booking_id,checkout_session_id,payment_id,amount_cents,currency)
  VALUES(target_booking,'cs_sql_extra','pi_sql_other',7150,'USD');
  RAISE EXCEPTION 'Expected unique checkout session';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN
  INSERT INTO rejected_payment_refunds(booking_id,checkout_session_id,payment_id,amount_cents,currency)
  VALUES(target_booking,'cs_sql_other','pi_sql_extra',7150,'USD');
  RAISE EXCEPTION 'Expected unique payment identity';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN
  INSERT INTO rejected_payment_refunds(booking_id,checkout_session_id,payment_id,amount_cents,currency,refund_id)
  VALUES(target_booking,'cs_sql_other','pi_sql_other',7150,'USD','re_sql_extra');
  RAISE EXCEPTION 'Expected unique refund identity';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN
  INSERT INTO rejected_payment_refunds(booking_id,checkout_session_id,payment_id,amount_cents,currency)
  VALUES(target_booking,'cs_sql_zero','pi_sql_zero',0,'USD');
  RAISE EXCEPTION 'Expected positive refund amount';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  INSERT INTO rejected_payment_refunds(booking_id,checkout_session_id,payment_id,amount_cents,currency)
  VALUES('ffffffff-ffff-4fff-8fff-ffffffffffff','cs_sql_missing','pi_sql_missing',7150,'USD');
  RAISE EXCEPTION 'Expected booking foreign key';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 UPDATE rejected_payment_refunds SET refund_status='failed' WHERE payment_id='pi_sql_extra';
 UPDATE rejected_payment_refunds SET refund_status='pending'
 WHERE payment_id='pi_sql_extra' AND coalesce(refund_status,'') NOT IN ('failed','canceled') AND coalesce(refund_status,'')<>'succeeded';
 IF (SELECT refund_status FROM rejected_payment_refunds WHERE payment_id='pi_sql_extra')<>'failed'
 THEN RAISE EXCEPTION 'Delayed response overwrote terminal refund failure'; END IF;
 IF (SELECT payment_id FROM bookings WHERE id=target_booking)<>'pi_sql_original'
 THEN RAISE EXCEPTION 'Rejected payment replaced canonical payment'; END IF;
END $$;

-- Failures correct previously delivered success mail and include partial refunds.
DO $$
DECLARE target_booking uuid; prior_delivery timestamp := timestamp '2026-09-06 00:00:00';
BEGIN
 PERFORM audit_book('refund-full','2099-12-05');
 SELECT id INTO target_booking FROM bookings WHERE booking_number='refund-full';
 UPDATE bookings SET status='confirmed',payment_id='pi_mail_full',paid_at=now() WHERE id=target_booking;
 IF (SELECT string_agg(recipient,',' ORDER BY recipient) FROM booking_mail_outbox
     WHERE booking_id=target_booking AND kind IN ('confirmed','request_confirmed'))
     IS DISTINCT FROM 'operator,team,traveler'
 THEN RAISE EXCEPTION 'A confirmed booking must notify the traveler, the business and the team'; END IF;
 UPDATE bookings SET status='cancelled',cancellation_requested_at=now(),cancellation_refund_cents=7150 WHERE id=target_booking;
 UPDATE bookings SET status='refunded',refund_id='re_mail_full',refund_status='succeeded' WHERE id=target_booking;
 UPDATE booking_mail_outbox SET delivered_at=prior_delivery WHERE booking_id=target_booking AND kind IN ('cancelled','refunded');
 UPDATE bookings SET status='cancelled',refund_status='failed' WHERE id=target_booking;
 IF (SELECT string_agg(recipient,',' ORDER BY recipient) FROM booking_mail_outbox
     WHERE booking_id=target_booking AND kind='refund_failed' AND delivered_at IS NULL)
     IS DISTINCT FROM 'operator,team,traveler'
 THEN RAISE EXCEPTION 'A failed full refund must queue distinct traveler, operator and support notifications'; END IF;
 IF (SELECT count(*) FROM booking_mail_outbox WHERE booking_id=target_booking
     AND kind IN ('cancelled','refunded') AND delivered_at=prior_delivery)<>6
 THEN RAISE EXCEPTION 'Failure must preserve previously delivered cancellation and refund mail'; END IF;
 IF NOT EXISTS(SELECT 1 FROM bookings WHERE id=target_booking AND status='cancelled'
     AND payment_id='pi_mail_full' AND refund_id='re_mail_full' AND cancellation_refund_cents=7150)
 THEN RAISE EXCEPTION 'Failure notification changed canonical payment or refund intent'; END IF;

 UPDATE booking_mail_outbox SET delivered_at=prior_delivery WHERE booking_id=target_booking AND kind='refund_failed';
 UPDATE bookings SET refund_status='failed' WHERE id=target_booking;
 UPDATE bookings SET refund_status='canceled' WHERE id=target_booking;
 UPDATE bookings SET updated_at=now() WHERE id=target_booking;
 IF (SELECT count(*) FROM booking_mail_outbox WHERE booking_id=target_booking AND kind='refund_failed')<>3
     OR (SELECT count(*) FROM booking_mail_outbox WHERE booking_id=target_booking AND kind='refund_failed' AND delivered_at=prior_delivery)<>3
 THEN RAISE EXCEPTION 'Duplicate failure updates must not recreate delivered notifications'; END IF;

 PERFORM audit_book('refund-partial','2099-12-06');
 SELECT id INTO target_booking FROM bookings WHERE booking_number='refund-partial';
 UPDATE bookings SET status='confirmed',payment_id='pi_mail_partial',paid_at=now() WHERE id=target_booking;
 UPDATE bookings SET status='cancelled',cancellation_requested_at=now(),cancellation_refund_cents=3575,
     refund_id='re_mail_partial',refund_status='pending' WHERE id=target_booking;
 UPDATE booking_mail_outbox SET delivered_at=prior_delivery WHERE booking_id=target_booking AND kind='cancelled';
 UPDATE bookings SET refund_status='failed' WHERE id=target_booking;
 IF (SELECT string_agg(recipient,',' ORDER BY recipient) FROM booking_mail_outbox
     WHERE booking_id=target_booking AND kind='refund_failed' AND delivered_at IS NULL)
     IS DISTINCT FROM 'operator,team,traveler'
 THEN RAISE EXCEPTION 'A partial refund failure must notify even without a booking status change'; END IF;
 IF NOT EXISTS(SELECT 1 FROM bookings WHERE id=target_booking AND status='cancelled' AND cancellation_refund_cents=3575)
     OR (SELECT count(*) FROM booking_mail_outbox WHERE booking_id=target_booking AND kind='cancelled' AND delivered_at=prior_delivery)<>3
 THEN RAISE EXCEPTION 'Partial failure must preserve cancellation state and prior mail'; END IF;

 PERFORM audit_book('refund-immediate-failure','2099-12-07');
 SELECT id INTO target_booking FROM bookings WHERE booking_number='refund-immediate-failure';
 UPDATE bookings SET status='confirmed',payment_id='pi_mail_immediate',paid_at=now() WHERE id=target_booking;
 UPDATE bookings SET status='cancelled',cancellation_requested_at=now(),cancellation_refund_cents=7150 WHERE id=target_booking;
 UPDATE bookings SET refund_id='re_mail_immediate',refund_status='canceled' WHERE id=target_booking;
 IF (SELECT count(*) FROM booking_mail_outbox WHERE booking_id=target_booking AND kind='refund_failed')<>3
 THEN RAISE EXCEPTION 'The first persisted refund failure must queue notifications from a NULL prior status'; END IF;

 PERFORM audit_book('refund-no-intent','2099-12-08');
 SELECT id INTO target_booking FROM bookings WHERE booking_number='refund-no-intent';
 UPDATE bookings SET payment_id='pi_mail_untracked',refund_id='re_mail_untracked',refund_status='failed' WHERE id=target_booking;
 IF EXISTS(SELECT 1 FROM booking_mail_outbox WHERE booking_id=target_booking AND kind='refund_failed')
 THEN RAISE EXCEPTION 'Untracked manual refunds must not create canonical cancellation notifications'; END IF;
END $$;

INSERT INTO listings(id,operator_id,island_id,type,title,slug,status,price_amount,price_currency,price_unit,max_guests,cancellation_policy)
 VALUES('20000000-0000-4000-8000-000000000010','10000000-0000-4000-8000-000000000001',900001,'transfer','Audit transfer','audit-transfer','active',100,'USD','trip',8,'moderate'),
       ('20000000-0000-4000-8000-000000000011','10000000-0000-4000-8000-000000000001',900001,'dining','Audit dining','audit-dining','active',65,'USD','person',8,'moderate');
INSERT INTO listing_trusted_contacts(listing_id,original_operator_id,phone,source,source_reference)
 SELECT id,'10000000-0000-4000-8000-000000000003','+14735550100','google-places','synthetic-independent-source' FROM listings WHERE id IN ('20000000-0000-4000-8000-000000000010','20000000-0000-4000-8000-000000000011');
INSERT INTO listing_claims(id,listing_id,operator_id,status,contact_name,contact_phone)
 SELECT ('30000000-0000-4000-8000-0000000000'||right(id::text,2))::uuid,id,'10000000-0000-4000-8000-000000000001','approved','Synthetic operator','+14735550100' FROM listings WHERE id IN ('20000000-0000-4000-8000-000000000010','20000000-0000-4000-8000-000000000011');
INSERT INTO listing_claim_verifications(id,listing_id,operator_id,claim_id,target_phone,service_sid,provider_account_id,provider_verification_id,status,provider_approved_at,verified_at)
 SELECT ('40000000-0000-4000-8000-0000000000'||right(l.id::text,2))::uuid,l.id,'10000000-0000-4000-8000-000000000001',c.id,'+14735550100','VA_sql_fixture','AC_sql_fixture','VE_sql_'||right(l.id::text,2),'verified',now(),now() FROM listings l JOIN listing_claims c ON c.listing_id=l.id WHERE l.id IN ('20000000-0000-4000-8000-000000000010','20000000-0000-4000-8000-000000000011');
INSERT INTO listing_onboarding(listing_id,operator_id,verified_claim_id,business_legal_name,business_country,business_address,representative_name,authority_accepted_at,terms_version,terms_accepted_at,stripe_account_id,provider_environment,platform_account_id,provider_country,charges_enabled,payouts_enabled,details_submitted,card_payments_active,transfers_active,provider_checked_at,activated_at)
 SELECT l.id,'10000000-0000-4000-8000-000000000001',v.id,'Synthetic company','CA','Synthetic address for database tests','Synthetic representative',now(),'2026-10-27',now(),'acct_sqloperator','test','acct_sqlplatform','CA',true,true,true,true,true,now(),now() FROM listings l JOIN listing_claim_verifications v ON v.listing_id=l.id WHERE l.id IN ('20000000-0000-4000-8000-000000000010','20000000-0000-4000-8000-000000000011');
INSERT INTO availability(listing_id,date,spots,spots_remaining,is_blocked)
 SELECT l.id,'2099-12-09',8,8,false FROM listings l WHERE l.id IN ('20000000-0000-4000-8000-000000000010','20000000-0000-4000-8000-000000000011');

SELECT vakaygo_confirm_listing_price(id,operator_id,price_version) FROM listings WHERE id IN ('20000000-0000-4000-8000-000000000010','20000000-0000-4000-8000-000000000011');
DO $$ BEGIN
 INSERT INTO bookings(booking_number,traveler_id,operator_id,listing_id,start_date,guest_count,subtotal,service_fee,total_amount,currency,payment_method,transfer_vehicle_type,transfer_round_trip)
 VALUES('audit-transfer','10000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000010','2099-12-09',2,252,0,252,'USD','card','suv',true);
 IF NOT EXISTS(SELECT 1 FROM bookings WHERE booking_number='audit-transfer' AND subtotal=252 AND total_amount=252 AND transfer_vehicle_type='suv' AND transfer_round_trip)
 THEN RAISE EXCEPTION 'Transfer options and server price were not preserved'; END IF;
 BEGIN
  INSERT INTO bookings(booking_number,traveler_id,operator_id,listing_id,start_date,guest_count,subtotal,total_amount,currency,payment_method,transfer_vehicle_type,transfer_round_trip)
  VALUES('audit-transfer-price','10000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000010','2099-12-09',1,140,140,'USD','card','suv',true);
  RAISE EXCEPTION 'Expected transfer price rejection';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'VG_BOOKING:%price%' THEN RAISE; END IF; END;
 BEGIN
  INSERT INTO bookings(booking_number,traveler_id,operator_id,listing_id,start_date,guest_count,subtotal,total_amount,currency,payment_method,transfer_vehicle_type,transfer_round_trip)
  VALUES('audit-transfer-vehicle','10000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000010','2099-12-09',1,100,100,'USD','card','hovercraft',false);
  RAISE EXCEPTION 'Expected transfer vehicle rejection';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'VG_BOOKING:%vehicle%' THEN RAISE; END IF; END;
 INSERT INTO bookings(booking_number,traveler_id,operator_id,listing_id,status,start_date,guest_count,subtotal,total_amount,payment_method)
 VALUES('audit-table-request','10000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000011','requested','2099-12-09',2,130,130,'card');
 IF NOT EXISTS(SELECT 1 FROM bookings WHERE booking_number='audit-table-request' AND subtotal=0 AND total_amount=0 AND payment_method='none')
 THEN RAISE EXCEPTION 'Dining table request was not zeroed'; END IF;
 INSERT INTO bookings(booking_number,traveler_id,operator_id,listing_id,start_date,guest_count,subtotal,total_amount,currency,payment_method)
 VALUES('audit-paid-dining','10000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000011','2099-12-09',2,130,130,'USD','card');
 IF NOT EXISTS(SELECT 1 FROM bookings WHERE booking_number='audit-paid-dining' AND status='pending' AND total_amount=130 AND payment_method='card')
 THEN RAISE EXCEPTION 'Ordinary dining experience did not remain paid'; END IF;
 BEGIN
  INSERT INTO bookings(booking_number,traveler_id,operator_id,listing_id,start_date,guest_count,subtotal,total_amount,currency,payment_method,transfer_vehicle_type,transfer_round_trip)
  VALUES('audit-dining-transfer','10000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000011','2099-12-09',1,65,65,'USD','card','sedan',false);
  RAISE EXCEPTION 'Expected non-transfer options rejection';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'VG_BOOKING:%Transfer options%' THEN RAISE; END IF; END;
END $$;

-- Migration 0023: a calendar override prices its own date only; per-booking units are not multiplied by guests.
INSERT INTO availability(listing_id,date,spots,spots_remaining,price_override,is_blocked)
 VALUES('20000000-0000-4000-8000-000000000011','2099-12-10',8,8,80,false),('20000000-0000-4000-8000-000000000011','2099-12-11',8,8,NULL,false);
SELECT vakaygo_confirm_listing_price(id,operator_id,price_version) FROM listings WHERE id='20000000-0000-4000-8000-000000000011';
DO $$ BEGIN
 INSERT INTO bookings(booking_number,traveler_id,operator_id,listing_id,start_date,guest_count,subtotal,total_amount,currency,payment_method)
 VALUES('audit-override-date','10000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000011','2099-12-10',2,160,160,'USD','card');
 IF NOT EXISTS(SELECT 1 FROM bookings WHERE booking_number='audit-override-date' AND status='pending' AND subtotal=160)
 THEN RAISE EXCEPTION 'An override date was not priced at the override'; END IF;
 BEGIN
  INSERT INTO bookings(booking_number,traveler_id,operator_id,listing_id,start_date,guest_count,subtotal,total_amount,currency,payment_method)
  VALUES('audit-override-base','10000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000011','2099-12-10',2,130,130,'USD','card');
  RAISE EXCEPTION 'Expected the base price to be rejected on an override date';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'VG_BOOKING:%price%' THEN RAISE; END IF; END;
 INSERT INTO bookings(booking_number,traveler_id,operator_id,listing_id,start_date,guest_count,subtotal,total_amount,currency,payment_method)
 VALUES('audit-other-date','10000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000011','2099-12-11',2,130,130,'USD','card');
 IF NOT EXISTS(SELECT 1 FROM bookings WHERE booking_number='audit-other-date' AND status='pending')
 THEN RAISE EXCEPTION 'An override on another date still forced a price request'; END IF;
 UPDATE listings SET price_unit='event' WHERE id='20000000-0000-4000-8000-000000000011';
 PERFORM vakaygo_confirm_listing_price(id,operator_id,price_version) FROM listings WHERE id='20000000-0000-4000-8000-000000000011';
 INSERT INTO bookings(booking_number,traveler_id,operator_id,listing_id,start_date,guest_count,subtotal,total_amount,currency,payment_method)
 VALUES('audit-per-event','10000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000011','2099-12-11',3,65,65,'USD','card');
 IF NOT EXISTS(SELECT 1 FROM bookings WHERE booking_number='audit-per-event' AND subtotal=65)
 THEN RAISE EXCEPTION 'A per-event price was multiplied by guests'; END IF;
END $$;

-- Owner review, stale snapshots and checkout links. Keep downstream fixtures unchanged.
BEGIN;
DO $$
DECLARE
 target uuid:='20000000-0000-4000-8000-000000000001';
 actor uuid:='10000000-0000-4000-8000-000000000001';
 original uuid; receipt uuid; held uuid;
BEGIN
 SELECT price_version INTO original FROM listings WHERE id=target;
 SELECT vakaygo_confirm_listing_price(target,actor,original) INTO receipt;
 IF receipt IS NULL OR (SELECT count(*) FROM listing_price_confirmations WHERE listing_id=target)<>1
 THEN RAISE EXCEPTION 'Retrying must return the same receipt'; END IF;
 IF vakaygo_confirm_listing_price(target,'10000000-0000-4000-8000-000000000002',original) IS NOT NULL
 THEN RAISE EXCEPTION 'Another user confirmed a price'; END IF;
 UPDATE listings SET headline='Harmless content change' WHERE id=target;
 UPDATE availability SET spots_remaining=1 WHERE listing_id=target AND date='2099-12-29';
 IF NOT vakaygo_listing_bookable(target) THEN RAISE EXCEPTION 'Capacity or content edit reset pricing'; END IF;
 PERFORM audit_book('price-link','2099-12-29');
 SELECT id INTO held FROM bookings WHERE booking_number='price-link';
 IF NOT vakaygo_booking_price_current(held) THEN RAISE EXCEPTION 'Pending charge lacks its exact receipt'; END IF;
 UPDATE listing_price_confirmations SET confirmed_at=now()-interval '2160 hours',expires_at=now() WHERE id=receipt;
 IF vakaygo_listing_bookable(target) OR vakaygo_booking_price_current(held)
 THEN RAISE EXCEPTION 'Expired price stayed payable'; END IF;
 BEGIN
   PERFORM audit_book('expired-price','2099-12-30');
   RAISE EXCEPTION 'Booking succeeded with expired price';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'VG_BOOKING:%' THEN RAISE; END IF; END;
 PERFORM vakaygo_confirm_listing_price(target,actor,original);
 IF NOT vakaygo_listing_bookable(target) OR vakaygo_booking_price_current(held)
 THEN RAISE EXCEPTION 'Renewal must reopen new bookings only'; END IF;
 BEGIN
   UPDATE bookings SET status='confirmed',paid_at=now() WHERE id=held;
   RAISE EXCEPTION 'Old payment link revived';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'VG_BOOKING:%price%' THEN RAISE; END IF; END;
 UPDATE bookings SET status='cancelled' WHERE id=held;
 UPDATE listings SET price_amount=66 WHERE id=target;
 UPDATE listings SET price_amount=65 WHERE id=target;
 IF vakaygo_listing_price_current(target) OR vakaygo_confirm_listing_price(target,actor,original) IS NOT NULL
 THEN RAISE EXCEPTION 'Changing the price back restored the old review'; END IF;
 SELECT price_version INTO original FROM listings WHERE id=target;
 PERFORM vakaygo_confirm_listing_price(target,actor,original);
 UPDATE availability SET price_override=70 WHERE listing_id=target AND date='2099-12-30';
 IF vakaygo_listing_bookable(target) OR vakaygo_confirm_listing_price(target,actor,original) IS NOT NULL
 THEN RAISE EXCEPTION 'Unreviewed seasonal price became payable'; END IF;
 SELECT vakaygo_confirm_listing_price(id,actor,price_version) INTO receipt FROM listings WHERE id=target;
 IF NOT EXISTS(SELECT 1 FROM listing_price_confirmations WHERE id=receipt AND price_amount=65
   AND price_unit='person' AND price_currency='USD' AND operator_id=actor
   AND overrides::jsonb @> '[{"date":"2099-12-30","price":"70.00"}]'::jsonb)
 THEN RAISE EXCEPTION 'Receipt did not preserve the calendar'; END IF;
 DELETE FROM availability WHERE listing_id=target AND date='2099-12-30';
 IF vakaygo_listing_bookable(target) THEN RAISE EXCEPTION 'Deleted seasonal price kept approval'; END IF;
END $$;
ROLLBACK;
