# Wdrożenie ENCO Flow 2.1 na serwerze firmowym

Ten dokument opisuje wdrożenie aplikacji jako usługi Node.js za nginx. W środowisku produkcyjnym wymagany jest zewnętrzny PostgreSQL. Wbudowany PGlite służy wyłącznie do developmentu i testów.

## 1. Wymagania

- Linux z dostępem do sieci firmowej.
- Node.js 22.
- PostgreSQL dostępny z serwera aplikacji.
- nginx jako reverse proxy.
- Osobny użytkownik systemowy, np. `enco-flow`.
- Trzy niezależne lokalizacje: kod aplikacji, katalog danych aplikacji i katalog kopii zapasowych. Dane PostgreSQL pozostają w lokalizacji zarządzanej przez PostgreSQL.

Przykładowy układ katalogów:

```text
/opt/enco-flow/             # kod aplikacji
/srv/enco-flow/data/        # pliki zleceń, dokumenty, szablony, manifest i blokada
/srv/enco-flow/backups/     # kopie bazy i plików
/etc/enco-flow/enco-flow.env
```

`data` i `backups` muszą być poza repozytorium i poza sobą nawzajem. Backup nie może znajdować się wewnątrz katalogu danych. Katalog danych i backupu muszą mieć trwały wolumen oraz prawa zapisu dla użytkownika usługi.

## 2. PostgreSQL

Utwórz osobną bazę i użytkownika z minimalnymi uprawnieniami potrzebnymi do tworzenia i aktualizowania tabel aplikacji. Przykład dla administratora PostgreSQL:

```sql
CREATE ROLE enco_flow LOGIN PASSWORD 'UZUPELNIJ_SILNE_HASLO';
CREATE DATABASE enco_flow OWNER enco_flow;
```

Nie umieszczaj rzeczywistego hasła w repozytorium ani w pliku przykładowym. W środowisku firmowym użyj bezpiecznego sekretu. Dla połączeń wymagających TLS ustaw `PGSSLMODE=require`.

## 3. Zmienne środowiskowe

Utwórz plik `/etc/enco-flow/enco-flow.env` z prawami dostępu ograniczonymi do administratora i użytkownika usługi:

```dotenv
NODE_ENV=production
PORT=3000

DATABASE_URL=postgresql://enco_flow:UZUPELNIJ_SILNE_HASLO@127.0.0.1:5432/enco_flow
PGSSLMODE=disable

ENCO_FLOW_DATA_ROOT=/srv/enco-flow/data
ENCO_FLOW_BACKUP_ROOT=/srv/enco-flow/backups

ENCO_FLOW_REQUIRE_EXPLICIT_INIT=true
ENCO_FLOW_ALLOW_INIT=false
```

Przy PostgreSQL działającym na tym samym serwerze `PGSSLMODE=disable` jest przykładową konfiguracją lokalną. Dla połączenia przez sieć firmową użyj ustawień TLS wymaganych przez administratora bazy.

Alternatywnie zamiast `DATABASE_URL` można podać osobno `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD` i `PGDATABASE`. Produkcja nie zaakceptuje konfiguracji bez zewnętrznego PostgreSQL.

## 4. Pierwsze uruchomienie i migracja danych

1. Zatrzymaj poprzednią usługę, jeśli korzysta z tych samych danych.
2. Wykonaj niezależną kopię istniejącego katalogu danych i istniejącej bazy. Nie nadpisuj istniejących danych pustym katalogiem.
3. Umieść dotychczasowe pliki migracyjne w `$ENCO_FLOW_DATA_ROOT/legacy_2x/` przed pierwszym uruchomieniem nowej instalacji. Obsługiwane importy obejmują m.in. `customers.json`, `orders.json`, `tasks.json`, `sn_switchgear.json` i `door_orders.json`.
4. Jeśli konta użytkowników wymagają importu z zewnętrznego pliku, ustaw `ENCO_FLOW_LEGACY_USERS_FILE` na jego pełną ścieżkę.
5. Pierwsze uruchomienie wolno wykonać tylko wtedy, gdy wskazana baza i katalog danych są rzeczywiście przeznaczone do nowej instalacji. Tymczasowo ustaw `ENCO_FLOW_ALLOW_INIT=true`, pozostawiając `ENCO_FLOW_REQUIRE_EXPLICIT_INIT=true`.
6. Uruchom aplikację i sprawdź `/api/health`. Wymagany jest status `ok`, scenariusz pierwszego uruchomienia oraz potwierdzenie zastosowania wszystkich migracji.
7. Po poprawnej inicjalizacji ustaw `ENCO_FLOW_ALLOW_INIT=false` i zrestartuj usługę.
8. Nie kasuj katalogu `legacy_2x` ani oryginalnych plików JSON przed sprawdzeniem liczby i kompletności zaimportowanych rekordów przez odpowiedzialne działy.

Przy kolejnych uruchomieniach baza i manifest muszą wskazywać tę samą instalację. Brak bazy, brak wolumenu lub niezgodność identyfikatora instalacji powinny zatrzymać aplikację w trybie Fail-Safe. Nie obchodź tej blokady przez tworzenie pustych katalogów lub zmianę identyfikatora manifestu.

## 5. Instalacja aplikacji

W katalogu kodu:

```bash
npm install
npm run lint
npm test
npm run build
```

Uruchomienie produkcyjne:

```bash
npm start
```

`tsx` jest zależnością produkcyjną, ponieważ skrypt `start` uruchamia `server.ts`. Po instalacji z pominięciem zależności developerskich polecenie start nadal musi być dostępne.

## 6. Usługa systemd

Przykładowy plik `/etc/systemd/system/enco-flow.service`:

```ini
[Unit]
Description=ENCO Flow 2.1
Wants=network-online.target
After=network-online.target postgresql.service

[Service]
Type=simple
User=enco-flow
Group=enco-flow
WorkingDirectory=/opt/enco-flow
EnvironmentFile=/etc/enco-flow/enco-flow.env
ExecStart=/usr/bin/npm start
Restart=on-failure
RestartSec=5
KillSignal=SIGTERM
TimeoutStopSec=30
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/srv/enco-flow/data /srv/enco-flow/backups

[Install]
WantedBy=multi-user.target
```

Ścieżka do `npm` zależy od sposobu instalacji Node.js. Sprawdź ją poleceniem `command -v npm` i użyj rzeczywistej ścieżki w `ExecStart`.

Aktywacja i kontrola:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now enco-flow
sudo systemctl status enco-flow
sudo journalctl -u enco-flow -f
```

Usługa powinna działać na wewnętrznym porcie, np. 3000. Nie wystawiaj bezpośrednio portu aplikacji do Internetu, jeżeli dostęp ma odbywać się przez nginx i sieć firmową.

## 7. nginx i powiadomienia SSE

W konfiguracji nginx przekazuj zwykły ruch do Node.js. Strumień `/api/notifications/stream` wymaga wyłączonego buforowania, inaczej powiadomienia mogą docierać z opóźnieniem.

Przykładowe dyrektywy wewnątrz właściwego bloku `server`:

```nginx
location = /api/notifications/stream {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;
    proxy_cache off;
    proxy_read_timeout 1h;
    proxy_send_timeout 1h;
}

location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

Certyfikat TLS i przekierowanie HTTP do HTTPS należy skonfigurować zgodnie ze standardem obowiązującym w firmie. Przed przeładowaniem nginx uruchom `nginx -t`.

## 8. Kontrola po wdrożeniu

Po uruchomieniu wykonaj przynajmniej następujące kontrole:

- `/api/health` zwraca status `ok`, a nie Fail-Safe.
- Użytkownicy z różnych działów mogą się zalogować i widzą zakres uprawnień zgodny z profilem.
- Odczyt i zapis zleceń, stacji, PZD, magazynu SN i alokacji działa po ponownym zalogowaniu.
- Załączniki można wysyłać i pobierać z właściwymi uprawnieniami folderów.
- Testowe powiadomienie jest widoczne właściwemu działowi, a zdarzenie SSE dociera przez nginx.
- Backup obejmuje rekordy bazy i pliki; weryfikacja sum kontrolnych przechodzi.
- Testowe odtworzenie w izolowanym środowisku przywraca rekordy i pliki.
- Działy DH, Techniczny, Logistyka, Płochocińska i Pyskowice wykonują UAT na kopii danych, zanim aplikacja zastąpi dotychczasowy proces.

Nie uznawaj wdrożenia za gotowe wyłącznie na podstawie zielonego CI. Konieczne są także poprawne wolumeny, połączenie z rzeczywistym PostgreSQL, weryfikacja backupu i akceptacja UAT.
