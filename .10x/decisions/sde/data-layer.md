# SDE: data-layer

Plan: `decisions/engineering-manager/data-layer.md` · Approach: `decisions/senior-engineer/data-layer.md` · ADR-008

## DL-T1 Realtime spike: passed (2026-12-31)
The script was throwaway, in the session scratchpad, and nothing was committed. Tokens were HS256 JWTs signed with Node's `crypto` using `SUPABASE_JWT_SECRET`. No secret or token was printed.

**The secret.** `SUPABASE_JWT_SECRET` verifies the anon key's own signature when used as UTF-8 text. It doesn't when base64-decoded. So Supabase uses it as plain text, as ADR-008 assumed.

**Part (a): today's policy, read-only.** Each case joined `collab:<note>` in the test workspace `c6c70775…` with claims `sub`, `role: authenticated`, `aud: authenticated`, `iat` and `exp`:

| Case | Result |
|---|---|
| The owner (your account), correct secret | `SUBSCRIBED`. It stayed joined after `setAuth()` with a renewed token, and rejoined after `disconnect()` and a fresh join |
| Wrong secret | Refused: `JwtSignatureError: Failed to validate JWT signature` |
| Expired | Refused: `InvalidJWTToken: Token has expired …` |
| Correct secret, a `sub` that isn't a member | Refused by today's policy (`Unauthorized …`) |

- Today's `can_access_collab_topic` also passes for the owner when simulated read-only, with `set local role authenticated` and `request.jwt.claims`.
- **Finding:** supabase-js 2.121's `accessToken` option doesn't work for Realtime here. The first join went out before the callback's token arrived, and every case was refused with the anonymous message, even with a valid token.
- **Decision for DL-T18:** the transport doesn't use `accessToken`. It calls `await supabase.realtime.setAuth(token)` before each join and again on renewal. This is the fallback named in ADR-008 decision 5. A manual token survives a reconnect.

**Part (b): claim-based policies, with the user's go-ahead.** Two temporary policies were added to the live `realtime.messages`, covering only `spike-*` topics:
```sql
create policy "spike: claim receive" on realtime.messages for select to authenticated
  using (realtime.messages.extension = 'broadcast' and realtime.topic() like 'spike-%'
    and realtime.topic() in (select jsonb_array_elements_text(coalesce(auth.jwt() -> 'collab' -> 'read', '[]'::jsonb))));
create policy "spike: claim send" on realtime.messages for insert to authenticated
  with check (… the same, with 'write' …);
```

| Case | Result |
|---|---|
| `collab.read` lists the topic | `SUBSCRIBED` |
| `collab.write` lists it, send with ack | `ok`, and a listener received it |
| Read only, send | `error`, and nothing was delivered |
| The claim lists another topic | Refused |
| No `collab` claim | Refused |

- Both policies were dropped in a `finally` block. Afterwards `pg_policies` on `realtime.messages` showed only `collab: note access receive` and `collab: note access send`.
- The one test broadcast may sit in Realtime's message partitions until Supabase cleans them up.
- **For `000015`:** the same expressions, with `like 'collab:%'` in place of `like 'spike-%'`.

**Effect on the plan:** the ADR-008 fallbacks aren't needed. DL-T2 can start.
