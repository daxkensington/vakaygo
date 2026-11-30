CREATE TABLE "rate_limit_buckets" (
	"bucket_key" text PRIMARY KEY,
	"tokens" double precision NOT NULL,
	"last_refill" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION vakaygo_rate_limit(p_bucket_key text,p_max_tokens integer,p_refill_rate double precision)
RETURNS TABLE(allowed boolean,remaining integer,retry_after integer)
LANGUAGE plpgsql AS $$
DECLARE b rate_limit_buckets%ROWTYPE;
DECLARE available double precision;
BEGIN
 IF p_max_tokens<=0 OR p_refill_rate<=0 OR length(p_bucket_key)=0 OR length(p_bucket_key)>200 THEN
  RAISE EXCEPTION 'Invalid rate-limit bucket or configuration';
 END IF;
 INSERT INTO rate_limit_buckets(bucket_key,tokens,last_refill)
 VALUES(p_bucket_key,p_max_tokens,now()) ON CONFLICT(bucket_key) DO NOTHING;
 SELECT * INTO b FROM rate_limit_buckets WHERE bucket_key=p_bucket_key FOR UPDATE;
 available=LEAST(p_max_tokens,b.tokens+GREATEST(0,EXTRACT(EPOCH FROM(now()-b.last_refill)))*p_refill_rate);
 IF available>=1 THEN
  UPDATE rate_limit_buckets SET tokens=available-1,last_refill=now() WHERE bucket_key=p_bucket_key;
  RETURN QUERY SELECT true,floor(available-1)::integer,0;
 ELSE
  UPDATE rate_limit_buckets SET tokens=available,last_refill=now() WHERE bucket_key=p_bucket_key;
  RETURN QUERY SELECT false,0,CEIL((1-available)/p_refill_rate)::integer;
 END IF;
 IF random()<0.001 THEN
  DELETE FROM rate_limit_buckets WHERE last_refill<now()-interval '1 day';
 END IF;
END $$;
