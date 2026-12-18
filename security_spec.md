# ReplyFlow Firestore Security Specification

## 1. Data Invariants
1. Every document in `businesses`, `leads`, and `crmSyncLogs` MUST have an `ownerId` strictly equal to `request.auth.uid`, and every read/write requires `request.auth != null && request.auth.token.email_verified == true`.
2. Every document ID (`businessId`, `leadId`, `logId`) and relational ID (`businessId`, `leadId`) MUST match `^[a-zA-Z0-9_\-]+$` with length `1..128`.
3. A `Lead` or `CrmSyncLog` CANNOT be created without an existing parent document at `/businesses/{businessId}` whose `ownerId == request.auth.uid`.
4. `ownerId`, `businessId` (on leads/logs), and `createdAt` are immutable after creation; `createdAt` and `updatedAt` MUST equal `request.time`.
5. Once a `Lead` has `optedOut == true`, automated drip/stage transitions are locked and only staff/compliance/CRM metadata fields may be updated unless explicitly re-opted in.
6. `crmSyncLogs` is an append-only audit collection: `update` and `delete` are unconditionally denied.
7. List queries MUST evaluate `resource.data.ownerId == request.auth.uid` on the server; client filtering is never trusted.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return `PERMISSION_DENIED`)
1. Unauthenticated read or write on `/businesses/{id}` or `/leads/{id}` (`request.auth == null`).
2. Unverified email user (`email_verified: false`) attempting to create or list `/businesses`.
3. Identity spoofing on create: authenticated user creating `/businesses/{id}` with `ownerId: "victim_uid"`.
4. Cross-tenant IDOR read: authenticated user A calling `get` or `list` on `/businesses/{id}` or `/leads/{id}` owned by user B.
5. Shadow/ghost field injection on create: `/businesses/{id}` payload containing an unallowed key such as `isAdmin: true` or `billingBypass: true`.
6. Ghost field injection on update: updating `/businesses/{id}` with `affectedKeys` including `ownerId` or `createdAt` or `shadowFlag`.
7. Timestamp spoofing: creating `/leads/{id}` with a client-supplied past or future `createdAt` not equal to `request.time`.
8. Orphaned child creation: creating `/leads/{id}` referencing a non-existent `businessId` or a `businessId` owned by another user.
9. ID poisoning / Denial-of-Wallet: writing `/businesses/{1500_char_id}` or passing a 50,000-character string in `businessName` or >100 items in `messages`.
10. Array type poisoning: creating `/businesses/{id}` where `openSlotsSample` has numeric elements `[123]` instead of strings.
11. Terminal opt-out bypass: updating a `Lead` with `existing().optedOut == true` to inject new outbound drip messages (`stage: 'silent_drip_2'`).
12. Audit log tampering: attempting `update` or `delete` on any document in `/crmSyncLogs/{logId}`.
