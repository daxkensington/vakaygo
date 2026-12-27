const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

const source = ts.transpileModule(fs.readFileSync(path.join(__dirname,"../../server/business-onboarding.ts"),"utf8"),{
  compilerOptions:{ module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true },
}).outputText;
const countrySource = ts.transpileModule(fs.readFileSync(path.join(__dirname,"../../lib/countries.ts"),"utf8"),{
  compilerOptions:{ module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022 },
}).outputText;
const countryModule={exports:{}};
vm.runInNewContext(countrySource,{module:countryModule,exports:countryModule.exports},{filename:"countries.ts"});
const termsModule={exports:{}};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname,"../../lib/operator-terms.ts"),"utf8"),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
}).outputText,{module:termsModule,exports:termsModule.exports},{filename:"operator-terms.ts"});
const id = "11111111-1111-4111-8111-111111111111";
const operator = "22222222-2222-4222-8222-222222222222";
const baseEnv = { DATABASE_URL:"postgresql://synthetic.invalid/test",BOOKINGS_ENABLED:"true",STRIPE_SECRET_KEY:"sk_test_synthetic",
  STRIPE_PLATFORM_ACCOUNT_ID:"acct_platform",STRIPE_CONNECT_COUNTRIES:"CA",TWILIO_ACCOUNT_SID:"AC"+"0".repeat(32),
  TWILIO_AUTH_TOKEN:"synthetic",TWILIO_VERIFY_SERVICE_SID:"VA"+"1".repeat(32) };
function readyContext() {
  return { listing_id:id,operator_id:operator,title:"Synthetic business",slug:"synthetic",island_slug:"synthetic",
    listing_status:"active",claim_valid:true,listing_valid:true,db_bookable:true,launch_enabled:true,
    price_current:true,ready_except_price:true,price_amount:"95.00",price_currency:"USD",price_unit:"person",
    config_environment:"test",config_platform:"acct_platform",config_countries:["CA"],
    onboarding:{ listing_id:id,operator_id:operator,verified_claim_id:"verified",business_legal_name:"Synthetic Ltd",
      business_country:"CA",business_address:"123 Synthetic Road",representative_name:"Synthetic Operator",
      authority_accepted_at:new Date().toISOString(),terms_version:"2026-10-27",terms_accepted_at:new Date().toISOString(),
      stripe_account_id:"acct_connected",provider_environment:"test",platform_account_id:"acct_platform",provider_country:"CA",
      charges_enabled:true,payouts_enabled:true,details_submitted:true,card_payments_active:true,transfers_active:true,
      provider_checked_at:new Date().toISOString(),provider_version:1,provider_revoked_at:null,connect_attempt_id:"attempt",
      activated_at:new Date().toISOString(),suspended_at:null } };
}
function load(options={}) {
  const calls=[],expired=[],invalidated=[];
  const query=async(text,params)=>{calls.push({text,params});return options.query?options.query(text,params):[options.context||readyContext()];};
  const stripe={ getAccountStatus:async()=>({
    accountId:"acct_connected",platformAccountId:"acct_platform",operatorId:operator,listingId:id,country:"CA",
    chargesEnabled:true,payoutsEnabled:true,detailsSubmitted:true,cardPaymentsActive:true,transfersActive:true,disabledReason:null,
  }),...options.stripe };
  const imports={
    "@neondatabase/serverless":{neon:()=>({query})},
    "twilio":options.twilio||(()=>{throw Error("Unexpected provider write");}),
    "next/server":{NextResponse:{json:(body,init)=>({body,...init})}},
    "@/server/admin-auth":{requireUser:async()=>({ok:true,userId:operator,role:"operator"})},
    "@/server/stripe":stripe,
    "@/server/booking-checkout-safety":{expireListingPendingCheckouts:async value=>expired.push(value)},
    "@/lib/revalidate-listing":{revalidateListing:async value=>invalidated.push(value)},
    "@/lib/countries":countryModule.exports,
    "@/lib/operator-terms":termsModule.exports,
    "@/lib/logger":{logger:{error:()=>{}}},
  };
  const testModule={exports:{}};
  const context={module:testModule,exports:testModule.exports,require:name=>name==="node:crypto"?require(name):imports[name],
    process:{env:{...baseEnv,...options.env}},console,URL,Date,setTimeout,clearTimeout};
  vm.runInNewContext(source,context,{filename:"business-onboarding.ts"});
  return {api:testModule.exports,calls,expired,invalidated};
}
test("the owner sees why payout details were sent back, and only then",async()=>{
  const status=async(profile)=>{const context=readyContext();context.payout_profile={id:"p",listing_id:id,operator_id:operator,payout_method:"wise",payout_currency:"USD",
    tax_details_confirmed_at:new Date().toISOString(),w8ben_certified:false,w8ben_signed_at:null,revoked_at:null,...profile};
    return (await load({context}).api.getOnboardingStatus(id,operator)).payoutProfile;};
  assert.equal((await status({status:"rejected",admin_notes:"The account name is not the company's"})).note,"The account name is not the company's");
  assert.equal((await status({status:"rejected",admin_notes:null})).note,null);
  assert.equal((await status({status:"verified",admin_notes:"internal"})).note,null);
});

test("fully verified and activated business is eligible only with both launch gates",async()=>{
  const {api}=load();
  const result=await api.getListingBookingEligibility(id);
  assert.equal(result.eligible,true);assert.equal(result.stripeAccountId,"acct_connected");
  for(const env of [{BOOKINGS_ENABLED:"false"},{BOOKINGS_ENABLED:""},{STRIPE_PLATFORM_ACCOUNT_ID:""},{STRIPE_SECRET_KEY:"sk_live_synthetic"},{STRIPE_CONNECT_COUNTRIES:""}]) {
    assert.equal((await load({env}).api.getListingBookingEligibility(id)).eligible,false);
  }
});
test("only a missing price on an otherwise ready listing surfaces a price request",async()=>{
  const context=readyContext();context.price_current=false;context.db_bookable=false;
  const {api}=load({context});
  const result=await api.getListingBookingEligibility(id);
  assert.equal(result.eligible,false);assert.equal(result.reason,"price_unconfirmed");assert.equal(result.price,undefined);
  assert.equal((await api.getOnboardingStatus(id,operator)).priceCurrent,false);
  context.ready_except_price=false;
  assert.equal((await api.getListingBookingEligibility(id)).reason,"onboarding_incomplete");
  context.launch_enabled=false;
  assert.equal((await api.getListingBookingEligibility(id)).reason,"bookings_disabled");
});
test("legacy ownership and editable JSON cannot establish a verified claim",async()=>{
  const ctx=readyContext();ctx.onboarding=null;ctx.claim_valid=false;ctx.type_data={unclaimed:false,claimedAt:new Date().toISOString(),claimId:"forged"};
  const result=await load({context:ctx}).api.getListingBookingEligibility(id);
  assert.equal(result.eligible,false);assert.equal(result.reason,"unclaimed");
});
for(const [name,change] of [
 ["database launch disabled",ctx=>ctx.launch_enabled=false],
 ["database predicate denies",ctx=>ctx.db_bookable=false],
 ["owner/proof mismatch",ctx=>ctx.claim_valid=false],
 ["unpublished listing",ctx=>ctx.listing_status="paused"],
 ["invalid current availability",ctx=>ctx.listing_valid=false],
 ["different configured platform",ctx=>ctx.config_platform="acct_other"],
 ["unsupported DB country",ctx=>ctx.config_countries=[]],
 ["DB country superset mismatch",ctx=>ctx.config_countries=["CA","US"]],
 ["malformed DB country set",ctx=>ctx.config_countries=["CA","invalid"]],
 ["provider country mismatch",ctx=>ctx.onboarding.provider_country="US"],
 ["stale provider result",ctx=>ctx.onboarding.provider_checked_at=new Date(Date.now()-16*60*1000).toISOString()],
 ["future provider timestamp",ctx=>ctx.onboarding.provider_checked_at=new Date(Date.now()+100000).toISOString()],
 ["charges disabled",ctx=>ctx.onboarding.charges_enabled=false],
 ["payouts disabled",ctx=>ctx.onboarding.payouts_enabled=false],
 ["card capability disabled",ctx=>ctx.onboarding.card_payments_active=false],
 ["transfer capability disabled",ctx=>ctx.onboarding.transfers_active=false],
 ["revoked account",ctx=>ctx.onboarding.provider_revoked_at=new Date().toISOString()],
 ["business suspended",ctx=>ctx.onboarding.suspended_at=new Date().toISOString()],
 ["no explicit activation",ctx=>ctx.onboarding.activated_at=null],
 ["obsolete terms",ctx=>ctx.onboarding.terms_version="old"],
 ["missing authority attestation",ctx=>ctx.onboarding.authority_accepted_at=null],
]) test(name+" fails closed",async()=>{
  const ctx=readyContext();change(ctx);
  assert.equal((await load({context:ctx}).api.getListingBookingEligibility(id)).eligible,false);
});
test("global stop avoids provider access even when booking requests a refresh",async()=>{
  let read=false;
  const {api}=load({env:{BOOKINGS_ENABLED:"false"},stripe:{getAccountStatus:async()=>{read=true;throw Error("Unexpected");}}});
  assert.equal((await api.getListingBookingEligibility(id,{refreshProvider:true})).eligible,false);assert.equal(read,false);
});
test("provider failures clear positive readiness and expire pending payment links",async()=>{
  const ctx=readyContext();
  const h=load({query:async sql=>sql.includes("SELECT l.id")?[ctx]:[{listing_id:id}],stripe:{getAccountStatus:async()=>{throw Error("Unavailable");}}});
  await h.api.refreshListingPaymentReadiness(id);
  const update=h.calls.find(c=>c.text.includes("UPDATE listing_onboarding"));
  assert.equal(update.params[9],false);
  assert.match(update.text,/provider_version=\$3/);
  assert.deepEqual(h.expired,[id]);
});
test("provider identity mismatch cannot enable another operator's listing",async()=>{
  const ctx=readyContext();
  const h=load({query:async sql=>sql.includes("SELECT l.id")?[ctx]:[{listing_id:id}],stripe:{getAccountStatus:async()=>({
    accountId:"acct_connected",platformAccountId:"acct_platform",operatorId:"different",listingId:id,country:"CA",
    chargesEnabled:true,payoutsEnabled:true,detailsSubmitted:true,cardPaymentsActive:true,transfersActive:true,
  })}});
  await h.api.refreshListingPaymentReadiness(id);
  assert.equal(h.calls.find(c=>c.text.includes("UPDATE listing_onboarding")).params[9],false);
});
test("a concurrent invalidation defeats an older successful refresh",async()=>{
  const ctx=readyContext();let version=1,resolveRead,ready=false;
  const wait=new Promise(resolve=>resolveRead=resolve);
  const h=load({query:async(sql,params)=>{
    if(sql.includes("SELECT l.id"))return [ctx];
    if(sql.includes("WHERE stripe_account_id=$1")){version++;ready=false;return [];}
    if(sql.includes("provider_version=$3")){if(params[2]!==version)return [];ready=params[9];version++;return [{listing_id:id}];}
    throw Error("Unexpected query");
  },stripe:{getAccountStatus:async()=>{await wait;return {
    accountId:"acct_connected",platformAccountId:"acct_platform",operatorId:operator,listingId:id,country:"CA",
    chargesEnabled:true,payoutsEnabled:true,detailsSubmitted:true,cardPaymentsActive:true,transfersActive:true,
  };}}});
  const refresh=h.api.refreshListingPaymentReadiness(id);
  await new Promise(resolve=>setImmediate(resolve));
  await h.api.invalidateStripeAccountReadiness("acct_connected");
  resolveRead();await refresh;
  assert.equal(ready,false);assert.equal(version,2);
});
test("durably revoked account never contacts provider or clears revocation",async()=>{
  const ctx=readyContext();ctx.onboarding.provider_revoked_at=new Date().toISOString();let reads=0;
  const h=load({context:ctx,stripe:{getAccountStatus:async()=>{reads++;}}});
  await h.api.refreshListingPaymentReadiness(id);assert.equal(reads,0);assert.equal(h.calls.length,1);
});
test("claim start sends only the trusted stored phone, including voice option",async()=>{
  let sent;
  const v={id,claim_id:"claim",target_phone:"+14735550123"};
  const h=load({query:async(sql)=>sql.includes("SELECT source")?[{source:"google-places"}]:sql.includes("vakaygo_begin_claim")?[{id}]:sql.includes("SELECT * FROM listing_claim_verifications")?[v]:[{id}],
    twilio:()=>({verify:{v2:{services:()=>({verifications:{create:async input=>{sent=input;return {
      sid:"VE"+"2".repeat(32),accountSid:baseEnv.TWILIO_ACCOUNT_SID,serviceSid:baseEnv.TWILIO_VERIFY_SERVICE_SID,
      to:v.target_phone,status:"pending",
    };}}})}}})});
  await h.api.startClaimVerification(id,operator,"call");
  assert.equal(sent.to,v.target_phone);assert.equal(sent.channel,"call");
  const expiry=h.calls.find(call=>call.text.includes("SET status='expired'"));
  assert.match(expiry.text,/status IN \('sending','pending'\) AND expires_at<=now\(\)/);
  assert.deepEqual(Array.from(expiry.params),[id]);
  assert.ok(h.calls.some(call=>call.text.includes("vakaygo_begin_claim")));
});

test("email-only bookkeeping contacts never enter Twilio phone verification",async()=>{
  for(const source of ["email_otp","verified_claim"]) {
    let sends=0;
    const h=load({query:async()=>[{source}],twilio:()=>({verify:{v2:{services:()=>({verifications:{create:async()=>{sends++;throw Error("Must not dial bookkeeping contact");}}})}}})});
    await assert.rejects(h.api.startClaimVerification(id,operator,"sms"),/trusted business phone is unavailable/);
    assert.equal(sends,0);
    assert.equal(h.calls.length,1);
    assert.match(h.calls[0].text,/SELECT source/);
  }
});
test("unconfigured verification fails before any database/provider side effects",async()=>{
  const h=load({env:{TWILIO_VERIFY_SERVICE_SID:""}});
  await assert.rejects(h.api.startClaimVerification(id,operator),/unavailable/);
  assert.equal(h.calls.length,0);
});
test("wrong provider verification binding never transfers ownership",async()=>{
  const v={id,listing_id:id,operator_id:operator,claim_id:"claim",status:"pending",target_phone:"+14735550123",
    service_sid:baseEnv.TWILIO_VERIFY_SERVICE_SID,provider_account_id:baseEnv.TWILIO_ACCOUNT_SID,
    provider_verification_id:"VE"+"2".repeat(32),provider_approved_at:null};
  const h=load({query:async()=>[v],twilio:()=>({verify:{v2:{services:()=>({verificationChecks:{create:async()=>({
    sid:v.provider_verification_id,status:"approved",to:"+14735550999",serviceSid:v.service_sid,accountSid:v.provider_account_id,
  })}})}}})});
  await assert.rejects(h.api.completeClaimVerification(id,operator,"123456"),/incorrect/);
  assert.equal(h.calls.some(c=>c.text.includes("vakaygo_complete_claim")),false);
});

function claimStatusRow() {
  return {id,title:"Synthetic business",type:"tour",address:null,island_name:"Synthetic island",island_slug:"synthetic",slug:"synthetic-business",
    operator_id:operator,claim_valid:true,unclaimed:false,phone:"+14735550123",verification_busy_until:null,
    claim:{id:"claim",status:"approved"},verification:{id:"verified",status:"verified",claim_id:"claim",target_phone:"+14735550123",expires_at:new Date(Date.now()+600000).toISOString()}};
}
test("claim status requires current ownership and trusted proof instead of historical approval",async()=>{
  assert.equal((await load({query:async()=>[claimStatusRow()]}).api.getClaimStatus(id,operator)).claimVerified,true);
  for(const change of [row=>row.operator_id="33333333-3333-4333-8333-333333333333",row=>row.claim_valid=false,row=>row.claim.status="rejected"]) {
    const row=claimStatusRow();change(row);
    const status=await load({query:async()=>[row]}).api.getClaimStatus(id,operator);
    assert.equal(status.claimVerified,false);assert.equal(status.verification.state,"revoked");
  }
});
test("pending claims expose a competing phone lease and reject a changed trusted contact",async()=>{
  const row=claimStatusRow();row.unclaimed=true;row.claim=null;row.claim_valid=false;row.verification=null;row.verification_busy_until=new Date(Date.now()+600000).toISOString();
  const busy=await load({twilio:()=>({}),query:async()=>[row]}).api.getClaimStatus(id,operator);
  assert.equal(busy.verification.available,true);assert.equal(busy.verification.canStart,false);assert.equal(busy.verification.busyUntil,row.verification_busy_until);
  row.verification={...claimStatusRow().verification,status:"pending",target_phone:"+14735550999"};
  const changed=await load({twilio:()=>({}),query:async()=>[row]}).api.getClaimStatus(id,operator);
  assert.equal(changed.verification.state,"contact_changed");assert.equal(changed.verification.available,false);assert.equal(changed.verification.reason,"trusted_contact_changed");
  row.verification.expires_at=new Date(Date.now()-1000).toISOString();row.verification_busy_until=null;
  const expired=await load({twilio:()=>({}),query:async()=>[row]}).api.getClaimStatus(id,operator);
  assert.equal(expired.verification.state,"expired");assert.equal(expired.verification.available,true);assert.equal(expired.verification.canStart,true);
});
test("already verified resumes only the same current owned proof without requiring a live verification provider",async()=>{
  const ctx=readyContext(),previous={id:"verified",claim_id:"claim",status:"verified"};
  const fixture=(context)=>load({env:{TWILIO_VERIFY_SERVICE_SID:""},query:async sql=>sql.includes("SELECT * FROM listing_claim_verifications")?[previous]:[context]});
  assert.equal((await fixture(ctx).api.completeClaimVerification(id,operator,"123456")).claim.status,"approved");
  for(const change of [context=>context.operator_id="33333333-3333-4333-8333-333333333333",context=>context.claim_valid=false,context=>context.onboarding.verified_claim_id="new-proof"]) {
    const context=readyContext();change(context);const h=fixture(context);
    await assert.rejects(h.api.completeClaimVerification(id,operator,"123456"));
    assert.equal(h.calls.some(call=>call.text.includes("UPDATE")),false);assert.deepEqual(h.invalidated,[]);
  }
});
test("provider-approved completion requires the current trusted contact and releases its lease on rejection",async()=>{
  const proof={id,claim_id:"claim",status:"pending",target_phone:"+14735550123",service_sid:baseEnv.TWILIO_VERIFY_SERVICE_SID,
    provider_account_id:baseEnv.TWILIO_ACCOUNT_SID,provider_verification_id:"VE"+"2".repeat(32),provider_approved_at:new Date().toISOString()};
  for(const currentContact of [false,true]) {
    const h=load({twilio:()=>({}),query:async sql=>sql.includes("WITH trusted AS MATERIALIZED")?(currentContact?[{claim_id:"claim"}]:[]):[proof]});
    if(currentContact) { assert.equal((await h.api.completeClaimVerification(id,operator,"123456")).claim.status,"approved");assert.deepEqual(h.invalidated,[id]); }
    else { await assert.rejects(h.api.completeClaimVerification(id,operator,"123456"),/trusted business contact changed/);assert.deepEqual(h.invalidated,[]);assert.equal(h.calls.some(call=>call.text.includes("SET check_token=NULL")),true); }
    const completion=h.calls.find(call=>call.text.includes("WITH trusted AS MATERIALIZED"));
    assert.match(completion.text,/proof\.target_phone=t\.phone/);assert.match(completion.text,/FOR SHARE OF t/);
    assert.equal(completion.params[0],proof.id);assert.equal(completion.params[1],operator);
  }
});
test("onboarding management requires current owner even for an admin-role session",async()=>{
  const h=load();
  await assert.rejects(h.api.getOnboardingStatus(id,"33333333-3333-4333-8333-333333333333"),/do not own/);
});

test("discovery launch gate requires deployment and database provider configuration to agree",async()=>{
  const config={enabled:true,environment:"test",platform_account_id:"acct_platform",allowed_countries:["CA"]};
  const fixture=(row=config,env={})=>load({env,query:async()=>[row]}).api.bookingLaunchEnabled();
  assert.equal(await fixture(),true);
  for(const row of [
    {...config,enabled:false},
    {...config,environment:"live"},
    {...config,platform_account_id:"acct_other"},
    {...config,allowed_countries:[]},
    {...config,allowed_countries:["CA","US"]},
    {...config,allowed_countries:["US"]},
    {...config,allowed_countries:["ca"]},
    {...config,allowed_countries:[123]},
    {...config,allowed_countries:null},
  ]) assert.equal(await fixture(row),false);
  for(const env of [
    {BOOKINGS_ENABLED:"false"},{STRIPE_SECRET_KEY:"sk_live_synthetic"},{STRIPE_SECRET_KEY:""},
    {STRIPE_PLATFORM_ACCOUNT_ID:"acct_other"},{STRIPE_PLATFORM_ACCOUNT_ID:""},
    {STRIPE_CONNECT_COUNTRIES:""},{STRIPE_CONNECT_COUNTRIES:"CA,US"},{STRIPE_CONNECT_COUNTRIES:"CA,invalid"},
  ]) assert.equal(await fixture(config,env),false);
  assert.equal(await fixture({...config,allowed_countries:["US","CA","CA"]},{STRIPE_CONNECT_COUNTRIES:" ca, US,ca "}),true);
});
test("discovery launch gate fails closed on missing or unavailable database configuration",async()=>{
  assert.equal(await load({query:async()=>[]}).api.bookingLaunchEnabled(),false);
  assert.equal(await load({query:async()=>{throw Error("Database unavailable");}}).api.bookingLaunchEnabled(),false);
});

test("payment setup countries require the same exact configuration as booking eligibility",async()=>{
  const valid=await load().api.getOnboardingStatus(id,operator);
  assert.deepEqual(Array.from(valid.allowedPaymentCountries),["CA"]);
  for(const {context:ctx=readyContext(),env={}} of [
    {context:{...readyContext(),config_countries:["CA","US"]}},
    {context:{...readyContext(),config_countries:["CA","ZZ"]},env:{STRIPE_CONNECT_COUNTRIES:"CA,ZZ"}},
    {context:{...readyContext(),config_countries:[]}},
    {context:{...readyContext(),config_platform:"acct_other"}},
    {context:{...readyContext(),config_environment:"live"}},
    {env:{STRIPE_CONNECT_COUNTRIES:"CA,US"}},
    {env:{STRIPE_CONNECT_COUNTRIES:"CA,*"}},
    {env:{STRIPE_CONNECT_COUNTRIES:""}},
  ]) {
    let providerWrites=0;
    const h=load({context:ctx,env,stripe:{createAccountLink:async()=>{providerWrites++;},createConnectAccount:async()=>{providerWrites++;}}});
    assert.equal((await h.api.getOnboardingStatus(id,operator)).allowedPaymentCountries.length,0);
    await assert.rejects(h.api.connectOnboarding(id,operator,"synthetic@example.invalid"),/not enabled for this business country/);
    assert.equal(providerWrites,0);
    assert.equal(h.calls.some(call=>call.text.includes("UPDATE")),false);
  }
});

test("an enabled saved country can continue provider setup while bookings remain paused",async()=>{
  let linked;
  const h=load({env:{BOOKINGS_ENABLED:"false",APP_URL:"https://synthetic.example.invalid"},stripe:{createAccountLink:async(accountId,urls)=>{
    linked={accountId,urls};return "https://connect.stripe.com/synthetic";
  }}});
  assert.equal((await h.api.getOnboardingStatus(id,operator)).bookingsEnabled,false);
  assert.equal((await h.api.connectOnboarding(id,operator,"synthetic@example.invalid")).url,"https://connect.stripe.com/synthetic");
  assert.equal(linked.accountId,"acct_connected");
  assert.equal(linked.urls.returnUrl,`https://synthetic.example.invalid/operator/onboarding/${id}?stripe=success`);
});

const savedCompany={legalName:"Synthetic Ltd",country:"CA",address:"123 Synthetic Road",representativeName:"Synthetic Operator"};
const acceptedCompany={business:savedCompany,expectedBusiness:savedCompany,authorityAccepted:true,termsAccepted:true,termsVersion:"2026-10-27"};
test("unchanged company details and current terms do not pause bookings or expire checkouts",async()=>{
  const h=load({context:readyContext()});
  const status=await h.api.saveOnboarding(id,operator,acceptedCompany);
  assert.equal(status.eligible,true);
  assert.equal(h.calls.some(c=>c.text.includes("UPDATE listing_onboarding")),false);
  assert.deepEqual(h.expired,[]);
  assert.deepEqual(h.invalidated,[]);
});
test("company acceptance requires all four fields as originally reviewed, including for an update to terms only",async()=>{
  const ctx=readyContext();ctx.onboarding.terms_version="2026-09-06";
  const h=load({context:ctx});
  for(const expectedBusiness of [undefined,null,{},...Object.keys(savedCompany).map(key=>({...savedCompany,[key]:"Stale"}))]){
    await assert.rejects(h.api.saveOnboarding(id,operator,{...acceptedCompany,expectedBusiness}),e=>e.status===409);
  }
  assert.equal(h.calls.some(c=>c.text.includes("UPDATE listing_onboarding")),false);
  assert.deepEqual(h.expired,[]);
});
test("the agreement update rechecks company, terms and verified claim at write time",async()=>{
  const ctx=readyContext();ctx.onboarding.terms_version="2026-09-06";
  const h=load({query:async(sql,params)=>{
    if(!sql.includes("UPDATE listing_onboarding n SET business_legal_name"))return [ctx];
    for(const field of ["business_legal_name","business_country","business_address","representative_name"])assert.ok(sql.includes("coalesce(n."+field+",'')="));
    assert.ok(sql.includes("n.terms_version IS NOT DISTINCT FROM $12"));
    assert.ok(sql.includes("n.verified_claim_id=$13"));
    assert.deepEqual(Array.from(params).slice(7),[...Object.values(savedCompany),"2026-09-06","verified"]);
    return [];
  }});
  await assert.rejects(h.api.saveOnboarding(id,operator,acceptedCompany),e=>e.status===409);
  assert.deepEqual(h.expired,[]);assert.deepEqual(h.invalidated,[]);
});
test("actual worldwide company details can be saved without enabling a payment route",async()=>{
  const ctx=readyContext();ctx.onboarding.stripe_account_id=null;
  const h=load({query:async(sql,params)=>{
    if(sql.includes("UPDATE listing_onboarding n SET business_legal_name")) {
      ctx.onboarding.business_country=params[3];ctx.onboarding.activated_at=null;ctx.onboarding.provider_checked_at=null;
      return [{listing_id:id}];
    }
    return [ctx];
  }});
  const result=await h.api.saveOnboarding(id,operator,{expectedBusiness:savedCompany,business:{legalName:"Worldwide company",country:"jp",address:"123 Synthetic Road",representativeName:"Synthetic Operator"},
    authorityAccepted:true,termsAccepted:true,termsVersion:"2026-10-27"});
  assert.equal(result.business.country,"JP");assert.equal(result.requirements.business,true);assert.equal(result.eligible,false);
  assert.equal(result.allowedPaymentCountries.includes("JP"),false);
  await assert.rejects(h.api.connectOnboarding(id,operator,"synthetic@example.invalid"),/not enabled for this business country/);
  assert.deepEqual(h.expired,[id]);
});

test("unassigned and wildcard country values cannot be saved or made bookable",async()=>{
  for(const country of ["ZZ","XX","EU","UK","*"]) {
    const ctx=readyContext();ctx.onboarding.stripe_account_id=null;
    const h=load({context:ctx});
    await assert.rejects(h.api.saveOnboarding(id,operator,{expectedBusiness:savedCompany,business:{legalName:"Synthetic company",country,address:"123 Synthetic Road",representativeName:"Synthetic Operator"},
      authorityAccepted:true,termsAccepted:true,termsVersion:"2026-10-27"}));
    assert.equal(h.calls.some(call=>call.text.includes("UPDATE")),false);
    ctx.onboarding.business_country=country;ctx.onboarding.provider_country=country;
    ctx.config_countries=[country];
    assert.equal((await load({context:ctx,env:{STRIPE_CONNECT_COUNTRIES:country}}).api.getListingBookingEligibility(id)).eligible,false);
  }
});
