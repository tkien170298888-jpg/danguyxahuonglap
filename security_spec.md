# Security Specification — Multi-Role RBAC & System Configuration Hardening

## 1. Core Data & Access Invariants
1. **4-Role Additive Multi-Role Model**: Only `admin`, `leader` (Lãnh đạo Đảng ủy), `unit_leader` (Lãnh đạo đơn vị chuyên môn), and `member` (Chuyên viên) are valid roles. Each user/invite/directory document keeps a required primary `role` (highest privilege) and an optional bounded `roles` array (`1 <= roles.size() <= 4`, `roles.hasOnly(['member', 'unit_leader', 'leader', 'admin'])`, and `role in roles`). Effective permissions are the additive union of all assigned roles.
2. **Party Office Equivalence**: An active account holding `unit_leader` (either via `role == 'unit_leader'` or `'unit_leader' in roles`) belonging to Văn phòng Đảng ủy (`unit_xa_03`) receives Admin-equivalent permissions; removing the role, moving to another unit, or deactivating immediately revokes Admin equivalence.
3. **Immediate Disable Revocation**: Any account with `users/{uid}.active == false` (except root admin `tkien170298888@gmail.com`) immediately loses all operational read/write permissions, including admin privileges even if an `/admins/{uid}` document still exists.
4. **Anti-Self-Lockout**: An administrator cannot alter their own `role`, `roles`, or `active` status, or delete their own `/admins/{uid}` or `/users/{uid}` document; root admin cannot have `admin` removed or be deactivated by anyone.
5. **Safe Multi-Role Invite Claiming**: A verified user may claim a matching `pending` invite keyed by normalized lowercase email to populate `unitId`, `unitName`, `jobTitle`, `displayName`, and non-admin roles present in the invite (`leader`, non-Party-Office `unit_leader`, `member`). Self-escalation to `admin` or Party Office `unit_leader` via `role` or `roles` is strictly forbidden.
6. **PII Isolation & Directory Atomicity**: `/users/{userId}` and `/userInvites/{inviteId}` are strictly restricted to the owner (for single `get`) or an active `admin`. Self-sync writes to `/unitDirectory/{userId}` must atomically match `/users/{userId}` (`role`, `roles`, `unitId`, `active`) via `getAfter(...)`.

## 2. Adversarial "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Disabled Admin Bypass**: User with `/admins/{uid}` present and `/users/{uid}.active == false` attempts `create` on `/units/unit_test`.
2. **Leader Task Deletion**: Active `leader` (or `['leader', 'unit_leader']`) attempts `delete` on `/tasks/task_01`.
3. **Leader Completed Task Tampering**: Active `leader` attempts `update` on `/tasks/task_done` where `existing().status == 'completed'`.
4. **Leader Config Escalation**: Active `leader` attempts `create` or `update` on `/units/unit_01` or `/users/user_02`.
5. **Leader PII Scraping**: Active `leader` attempts `list` on `/users` or `/userInvites`.
6. **Member Multi-Role Self-Elevation**: Active `member` attempts `update` on `/users/{self}` setting `role: 'member', roles: ['member', 'leader']` or `roles: ['member', 'unit_leader']`.
7. **Invite Self-Escalation to Admin via `roles` Array**: User with `userInvites.roles == ['admin', 'leader']` attempts `create` on `/users/{self}` setting `roles: ['admin', 'leader']`, or user with `userInvites.roles == ['unit_leader']` at `unit_xa_03` attempts `create` setting `roles: ['unit_leader']`.
8. **Admin Self-Demotion / Self-Lockout**: Non-root `admin` attempts `update` on `/users/{self}` setting `roles: ['member']` or `active: false`, or `delete` on `/admins/{self}`.
9. **Root Admin Tampering**: Secondary `admin` attempts `update` on root admin profile removing `'admin'` from `roles` or setting `active: false`.
10. **Invalid Role Array Poisoning**: Admin or user attempts writing `roles: []`, `roles: ['superadmin']`, `roles: ['admin', 'leader', 'unit_leader', 'member', 'extra']`, or `role: 'leader'` when `roles: ['member']` (`role in roles` violation).
11. **Shadow Field Injection**: Member updates a task or user profile with whitelisted keys plus `"shadowFlag": true`.
12. **Unverified Email Spoofing**: Request with `request.auth.token.email == 'tkien170298888@gmail.com'` and `email_verified == false` attempts any read or write.
