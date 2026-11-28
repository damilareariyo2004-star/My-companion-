# Security Specification — Companion

## 1. Data Invariants
1. Every document in `/users/{userId}` and its subcollections (`reminders`, `routines`, `routineLogs`, `pushSubscriptions`) belongs strictly to the authenticated, email-verified user whose `request.auth.uid == userId`.
2. Every subcollection document stores `ownerId == request.auth.uid` and `id == <docId>`, both immutable after creation.
3. All `createdAt` and `updatedAt` timestamps are enforced via `request.time`; `createdAt` is immutable on update.
4. All IDs match `^[a-zA-Z0-9_\-]+$` and are `<= 128` characters. All strings have explicit `.size()` bounds.
5. `list` queries on all subcollections enforce `resource.data.ownerId == request.auth.uid` on the server side; `/users` root listing is completely denied.
6. `routineLogs` require the parent routine to exist in `/users/{userId}/routines/{routineId}` at creation time.

## 2. Adversarial "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. Unauthenticated read or write on `/users/uid1/reminders/r1`.
2. Authenticated user `uid2` attempting to read or list `/users/uid1/reminders`.
3. Authenticated user `uid1` with `email_verified: false` attempting to create a reminder.
4. `uid1` creating a reminder with `ownerId: "uid2"` (identity spoofing).
5. `uid1` creating a reminder with an extra shadow field `{ isAdmin: true }`.
6. `uid1` creating a reminder with `title` > 200 chars or `rawText` > 500 chars (resource poisoning).
7. `uid1` updating a reminder to mutate `createdAt` or `ownerId` (immortal field tampering).
8. `uid1` updating a reminder with a client-forged `updatedAt` timestamp instead of `request.time`.
9. `uid1` updating a reminder from `status: "done"` back or with invalid enum `status: "hacked"`.
10. `uid1` creating a routine with invalid `timeOfDay: "25:99"` or `repeatIntervalMinutes: 9999`.
11. `uid1` creating a `routineLog` referencing a non-existent `routineId` (orphaned record).
12. `uid1` using a 200-char or slash-injected document ID `{reminderId}` (`../other`).
