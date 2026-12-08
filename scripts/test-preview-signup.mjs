import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

// Only run against the local Render rehearsal with its disposable database.
const url = "http://127.0.0.1:3092";
const page = await fetch(url + "/register");
assert.match(await page.text(), /Create a test account/);
const email = "test_" + randomUUID().slice(0,8) + "@preview.invalid";
const password = randomUUID() + "Qa1";
const input = { email, password, firstName: "Test", lastName: "Shopper" };
function post(route, data) {
  return fetch(url + "/backend/api/auth/" + route, {
    method: "POST", headers: { "Content-Type": "application/json", Origin: "https://example.invalid" },
    body: JSON.stringify(data),
  });
}
assert.equal((await post("register", {...input, email:"blocked@example.invalid"})).status, 400);
assert.equal((await post("register", {...input, phone:"00000000"})).status, 400);
assert.equal((await post("register", {...input, password:"weak"})).status, 400);
const registered = await post("register", {...input, role:"ADMIN"});
assert.equal(registered.status, 201);
const result = await registered.json();
assert.equal(result.user.role, "CUSTOMER");
assert.equal(result.verificationRequired, false);
assert.equal((await post("register",input)).status,409);
assert.equal((await post("admin-login", {email,password})).status,401);
const login = await post("login",{email,password});
assert.equal(login.status,200);
const cookie = login.headers.getSetCookie().map(v=>v.split(";")[0]).join("; ");
const profile = await fetch(url+"/backend/api/customer/me",{headers:{cookie}});
assert.equal(profile.status,200);
assert.equal((await profile.json()).user.email,email);
assert.equal((await fetch(url+"/backend/api/admin/payment-gateway",{headers:{cookie}})).status,403);
console.log("PASS synthetic signup, duplicate and input checks, login, profile and admin isolation");

assert.equal(result.user.emailVerified, false);
const refreshed = await fetch(url + "/backend/api/auth/refresh", {
  method: "POST", headers: {cookie, Origin: "https://example.invalid"},
});
assert.equal(refreshed.status,200);
assert.equal((await post("login",{email,password:"wrong"})).status,401);
const signin = await (await fetch(url + "/login")).text();
assert.doesNotMatch(signin,/Need to verify your email/);
assert.match(signin,/Show password/);
console.log("PASS password-only customer access, session renewal and wrong password denial");
