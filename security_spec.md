# Security Specification: SMD Lab Inventory

## 1. Data Invariants
1. **Strict Ownership Isolation**: Every document under `/users/{userId}/...` belongs exclusively to `userId`. Only the authenticated, email-verified user with `request.auth.uid == userId` and `data.ownerId == request.auth.uid` may read or write.
2. **Path & ID Integrity**: All `{userId}`, `{componentId}`, `{transactionId}`, and `{logId}` path segments must match `^[a-zA-Z0-9_\-]+$` and be at most 128 characters.
3. **Component Bounds & Immutability**: `quantity` and `minStock` must be non-negative numbers (`>= 0` and `<= 10000000`). `createdAt` and `ownerId` are immutable once created. `photoUrl` may only be empty or an `http(s)://` URL.
4. **Photo Integrity**: `componentPhotos/{componentId}` requires the parent component document to exist (or be created atomically in the same batch via `existsAfter`), and `imageData` is strictly bounded (`<= 120000` chars) and must begin with `data:image/`.
5. **Immutable Stock Ledger**: `transactions` records are append-only (`update` and `delete` forbidden) with valid `action` (`IN`, `OUT`, `ADJUST`) and non-negative `beforeQty`/`afterQty`.
6. **Temporal Integrity**: All `createdAt` and `updatedAt` timestamps must match `request.time`.

## 2. The "Dirty Dozen" Payloads (Rejected with PERMISSION_DENIED)
1. Unauthenticated read/write to `/users/uid1/components/c1` (`request.auth == null`).
2. Cross-user read/write: `uid2` attempting to list or read `/users/uid1/components`.
3. Identity spoofing: `uid1` creating a component under `/users/uid1/components/c1` with `ownerId: "uid2"`.
4. Unverified email write: `request.auth.token.email_verified == false` attempting to create a component.
5. Ghost/Shadow field injection: creating a component with an extra `{ isAdmin: true }` field (`hasOnly` rejects).
6. Negative quantity poisoning: creating or updating a component with `quantity: -5`.
7. Resource exhaustion / oversized string: creating a component with a 10KB `value` or `binCode`.
8. Invalid path ID poisoning: accessing `/users/uid1/components/invalid$id` (`isValidId` rejects).
9. Timestamp spoofing: creating a component with client-forged `createdAt` not equal to `request.time`.
10. Immutable field tampering: updating `ownerId` or `createdAt` on an existing component.
11. Unbounded dictionary array: updating `meta/dictionaries` with > 50 `customTypes`.
12. Ledger tampering: attempting to `update` or `delete` an existing record in `/users/uid1/transactions/{transactionId}`.
