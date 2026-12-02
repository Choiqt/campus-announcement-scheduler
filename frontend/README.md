# Flutter Web client

Browser client for the Campus Announcement Scheduler. It talks only to the
project API (`backend/`) and contains no secrets.

## Run in development (hot reload)

```bash
# terminal 1 - API (from backend/)
npm run setup        # first time only
npm start

# terminal 2 - web client (from frontend/)
flutter create . --platforms=web --project-name campus_announcement_scheduler   # first time only, adds icons
flutter pub get
flutter run -d chrome --web-port 5000 --dart-define=API_BASE_URL=http://127.0.0.1:8080
```

## Build for the demo (served by the API on one address)

```bash
flutter build web --release
# then start the API and open http://127.0.0.1:8080
```

The API serves `frontend/build/web` automatically (see `STATIC_DIR` in `backend/.env`).

## Tests

```bash
flutter test
```

## Structure

| Path | Purpose |
|------|---------|
| `lib/main.dart` | App root, theme, sign-in gate |
| `lib/config.dart` | API base URL (`--dart-define=API_BASE_URL=...`), timeouts. No secrets. |
| `lib/api/` | HTTP client, correlation IDs, error mapping to `ApiException` |
| `lib/state/session.dart` | Signed-in user; token held in memory only |
| `lib/models.dart` | Data models matching `docs/openapi.yaml` |
| `lib/validators.dart` | Client validation that mirrors server rules (server stays authoritative) |
| `lib/screens/` | Login, Slots, Announcement form, Lists, Detail, Notifications, Board, Operations |
| `lib/widgets/` | Status chips (icon + text, not colour alone), loading/empty/error views |

Responsive breakpoints: under 640 px bottom navigation; 640-999 px compact rail; 1000 px and up extended rail.
