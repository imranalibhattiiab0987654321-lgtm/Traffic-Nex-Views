# TrafficNex Firestore Security Specification (Phase 0)

## Data Invariants
1. **Default-Deny Catch-All**: Any unmatched document path in Firestore denies all reads and writes.
2. **PII Isolation**: User email addresses exist exclusively under `/users/{userId}/private/{infoId}` and are readable/writable only by that exact authenticated verified user (`request.auth.uid == userId && email_verified == true`) or the bootstrapped owner (`imranaliking1126@gmail.com` with `email_verified == true`).
3. **Privilege Escalation Prevention**: Users creating their profile at `/users/{userId}` cannot self-assign `role == 'owner'` or `role == 'admin'`; clients may only initialize `role == 'analyst'` (unless verified bootstrapped owner email), and `role` cannot be escalated on update.
4. **Master Gate on Subcollections**: `/workspaces/{workspaceId}/urls/{urlId}` validates parent `/workspaces/{workspaceId}` ownership via `get()` so only the workspace owner can create, update, list, or delete target URLs.
5. **Owner-Only Ad Placement Control**: `/adPlacements/{slotId}` allows public read ONLY for active enabled ad placements (`resource.data.enabled == true`) or by the verified owner, and STRICTLY forbids create/update/delete from any user except the verified bootstrapped owner (`request.auth.token.email == 'imranaliking1126@gmail.com' && request.auth.token.email_verified == true`).
6. **Immutable Ownership & Temporal Integrity**: `createdAt`, `uid`, `ownerId` cannot mutate after creation, and timestamps must equal `request.time`.

## Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. Unauthenticated write to `/workspaces/uid1` -> denied (`request.auth == null`).
2. Non-owner (`attacker@gmail.com`, `email_verified: true`) updating `/adPlacements/slot_1_top_banner` -> denied (only bootstrapped verified owner allowed).
3. Spoofed unverified owner (`imranaliking1126@gmail.com`, `email_verified: false`) writing `/adPlacements/slot_1_top_banner` -> denied (`email_verified == true` required).
4. Cross-user PII read `GET /users/victimUid/private/info` by `otherUid` -> denied.
5. Privilege escalation create at `/users/uid1` with `role: 'owner'` by non-owner -> denied.
6. Shadow field injection `{ ...validWorkspace, isAdminBypass: true }` -> denied (`keys().hasOnly(...)`).
7. ID poisoning on `/workspaces/a...2000chars` -> denied (`isValidId()` <= 128 chars regex guard).
8. Forged past timestamp `{ ...validUrl, createdAt: timestamp(2020) }` -> denied (`createdAt == request.time`).
9. Orphaned subcollection write `/workspaces/missingParent/urls/u1` -> denied (`exists(...)` / `get(...)` parent check).
10. Over-sized array/string payload `focusCountries` size > 20 or `url` > 512 chars -> denied.
11. Unscoped `list` query on `/workspaces` without `ownerId == request.auth.uid` -> denied (`resource.data.ownerId == request.auth.uid`).
12. Owner-field hijack updating `ownerId` on `/workspaces/uid1` -> denied (`incoming().ownerId == existing().ownerId`).
