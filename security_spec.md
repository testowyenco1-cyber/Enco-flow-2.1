# Specyfikacja bezpieczeństwa Firestore — ENCO Flow 3.0 (Fundament)

## 1. Niezmienniki danych (Data Invariants)
1. **Default-Deny Safety Net**: Każdy niejawnie opisany zasób w `/databases/{database}/documents/{document=**}` jest domyślnie zablokowany (`allow read, write: if false`).
2. **Izolacja PII**: Dane prywatne (`/users/{userId}/private/{docId}`) mogą być czytane i modyfikowane wyłącznie przez właściciela (`request.auth.uid == userId`) lub zweryfikowanego administratora (`isAdmin()`).
3. **Niemodyfikowalny Audyt**: Wpisy w `/audit_logs/{logId}` są wyłącznie dopisywane (`create`), wymagają zgodności `actorId == request.auth.uid` oraz `createdAt == request.time`, a `update` i `delete` są całkowicie zablokowane.
4. **Brak samo-eskalacji uprawnień**: Użytkownik nie może modyfikować własnej roli administracyjnej ani nadpisywać pól spoza jawnej listy `keys().hasOnly(...)` i `affectedKeys().hasOnly(...)`.
5. **Integralność czasowa i limit rozmiarów**: Wszystkie znaczniki `createdAt`/`updatedAt` muszą pochodzić z `request.time`, wszystkie ID muszą spełniać `^[a-zA-Z0-9_-]+$` (<= 128 znaków), a każdy string i lista posiadają górny limit `.size()`.

## 2. Zestaw testowy "Dirty Dozen" (12 ładunków odrzucanych przez reguły)
1. **Unauthenticated read/write**: Odczyt `/users/u1` bez `request.auth` -> `PERMISSION_DENIED`.
2. **Unverified email write**: Zapis z `email_verified: false` -> `PERMISSION_DENIED`.
3. **Identity spoofing on create**: Próba utworzenia `/users/u1` z `ownerId: "u2"` przez `u1` -> `PERMISSION_DENIED`.
4. **Shadow field on create**: Próba dodania nieznanego pola `isSuperAdmin: true` do `/users/u1` -> `PERMISSION_DENIED`.
5. **Self-privilege escalation on update**: Próba zmiany `active` lub `ownerId` przez zwykłego użytkownika przy aktualizacji profilu -> `PERMISSION_DENIED`.
6. **PII leak attempt**: Próba odczytu `/users/u2/private/info` przez zalogowanego użytkownika `u1` -> `PERMISSION_DENIED`.
7. **ID poisoning (1.5 KB key)**: Próba zapisu dokumentu pod `/users/<1500-char-id>` -> `PERMISSION_DENIED`.
8. **Client timestamp forgery**: Próba utworzenia dokumentu z ręcznym `createdAt` różnym od `request.time` -> `PERMISSION_DENIED`.
9. **Audit log tampering**: Próba `update` lub `delete` istniejącego wpisu w `/audit_logs/{logId}` -> `PERMISSION_DENIED`.
10. **Audit actor spoofing**: Próba utworzenia wpisu `/audit_logs/{logId}` z `actorId` innym niż `request.auth.uid` -> `PERMISSION_DENIED`.
11. **Unbounded array injection**: Próba przekazania 20 działów w `departments` (limit `<= 5`) -> `PERMISSION_DENIED`.
12. **Blanket list query scraping**: Próba listowania `/users` lub `/audit_logs` przez nieuprawnionego użytkownika bez spełnienia warunku `resource.data` -> `PERMISSION_DENIED`.
