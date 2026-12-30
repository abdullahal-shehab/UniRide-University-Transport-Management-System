# UniRide REST API Documentation

Base URL: `http://localhost:3001/api/v1` (or your hosted API URL — both the web frontend and Windows Electron desktop app use the same base URL).

## Conventions

- **Authentication:** Bearer JWT in `Authorization: Bearer <token>` header. Tokens are issued by `POST /auth/login` and expire in `8h`.
- **Roles:** `student`, `faculty`, `transport_officer`, `driver`, `conductor`, `helper`, `admin`.
  - **Public:** no token required.
  - **Any Auth:** any signed-in role.
  - **Rider:** `student`, `faculty`.
  - **Staff:** `transport_officer`, `driver`, `conductor`, `helper`, `admin`.
  - **Officer:** `transport_officer`, `admin`.
  - **Admin:** `admin`.
- **Security:**
  - All data changes go through `/api/v1`.
  - The frontend never holds Firebase Admin credentials.
  - Tiered rate limiting returns `429` with `RateLimit-*` headers.
  - Security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`) are enabled on all responses.
  - Every protected route validates JWT, account active status, token version, role, and request input.
- **OSRM Routing:** All OSRM calls go through the backend (`/api/v1/routing/*`) with TTL caching (`OSRM_CACHE_TTL_MS`, `OSRM_ETA_CACHE_TTL_MS`) and automatic Haversine/straight-line fallback.
- **Error Format:** `{ "message": "Human-readable error description" }` with appropriate HTTP status (`400`, `401`, `403`, `404`, `409`, `429`, `500`).

---

## 1. System

| Method | Endpoint | Role | Description |
| --- | --- | --- | --- |
| `GET` | `/health` | Public | Server & backend service status (`firebase`/`local`, RTDB, FCM). |

**Example response (`GET /health`):**
```json
{
  "app": "uniride",
  "status": "ok",
  "database": "firebase",
  "realtimeDb": "firebase-rtdb",
  "messaging": "fcm"
}
```

---

## 2. Authentication & Profile (`/auth`)

| Method | Endpoint | Role | Description |
| --- | --- | --- | --- |
| `POST` | `/auth/register` | Public | Register a `student` or `faculty` account. Rate-limited. |
| `POST` | `/auth/login` | Public | Sign in with University ID or email and receive a JWT. Rate-limited. |
| `POST` | `/auth/forgot-password` | Public | Send Firebase Auth password reset email (does not reveal if email exists). |
| `GET` | `/auth/me` | Any Auth | Return current signed-in user profile. |
| `PUT` | `/auth/me` | Any Auth | Update `firstName`, `lastName`, `phone`. |
| `PUT` | `/auth/password` | Any Auth | Change password (increments `tokenVersion`, signing out older sessions). |

**Example (`POST /auth/login`):**
```json
{ "identifier": "2023100000471", "password": "password123" }
```
Response `200`:
```json
{ "token": "<jwt>", "user": { "id": "...", "role": "student", "studentId": "2023100000471", "email": "..." } }
```

**Example (`POST /auth/register`):**
```json
{
  "role": "student",
  "firstName": "Ayesha",
  "lastName": "Karim",
  "email": "ayesha@university.edu",
  "studentId": "2023100000471",
  "password": "password123"
}
```

---

## 3. Routes (Read)

| Method | Endpoint | Role | Description |
| --- | --- | --- | --- |
| `GET` | `/routes` | Any Auth | List all routes with stop coordinates, types (`pickup`/`dropoff`/`both`), and colors. |
| `GET` | `/routes/:id` | Any Auth | Get a single route by ID. |

---

## 4. Seat Booking (`/trips`, `/bookings`)

| Method | Endpoint | Role | Description |
| --- | --- | --- | --- |
| `GET` | `/trips` | Rider | List upcoming bookable trips matching user's fleet (`student`/`faculty`) and female verification. |
| `GET` | `/trips/:id/seats` | Rider | Return trip summary and seat map (`free`, `taken`, `reserved`, `mine`). |
| `POST` | `/trips/:id/bookings` | Rider | Book a seat (`{ "seat": 5 }`). Enforces one seat per rider and atomic seat locking. |
| `GET` | `/bookings` | Rider | List current user's bookings. |
| `POST` | `/bookings/:id/cancel` | Rider | Cancel a booking and release its seat lock. |

**Example (`POST /trips/:id/bookings`):**
```json
{ "seat": 5 }
```
Response `201`:
```json
{ "item": { "id": "...", "tripId": "...", "seat": 5, "status": "booked", "bookedAt": "..." } }
```

---

## 5. Transport Officer, Fleet, Routes & Schedules

| Method | Endpoint | Role | Description |
| --- | --- | --- | --- |
| `GET` | `/officer/dashboard` | Officer | Aggregated KPIs (buses, active trips, occupancy, boarded, delays, expiring licenses) + announcements. |
| `GET` | `/transport/crew` | Officer | List active drivers, conductors, and helpers for scheduling dropdowns. |
| `GET` | `/transport/buses` | Officer | List all buses. |
| `POST` | `/transport/buses` | Officer | Create a bus (`name`, `fleet`, `capacity`, `plateNumber`, `femaleOnly`). |
| `PUT` | `/transport/buses/:id` | Officer | Update a bus (protected against invalidating booked seats). |
| `DELETE` | `/transport/buses/:id` | Officer | Delete an unused bus. |
| `GET` | `/transport/routes` | Officer | List all routes. |
| `POST` | `/transport/routes` | Officer | Create a route (`name`, `description`, `color`, `stops`). |
| `PUT` | `/transport/routes/:id` | Officer | Update a route (fires `route_change` alerts if stops change on open trips). |
| `DELETE` | `/transport/routes/:id` | Officer | Delete an unused route. |
| `GET` | `/transport/trips` | Officer | List all trips. |
| `POST` | `/transport/trips` | Officer | Create a trip with bus/driver/helper overlap conflict detection. |
| `PUT` | `/transport/trips/:id` | Officer | Update a trip (triggers notifications on delay/cancel/reschedule). |
| `DELETE` | `/transport/trips/:id` | Officer | Delete a trip without bookings. |
| `POST` | `/transport/trips/check-conflict` | Officer | Preview conflict detection before saving/rescheduling. |
| `POST` | `/transport/trips/:id/reschedule` | Officer | Move trip date/time with conflict check and rider notification. |
| `POST` | `/transport/trips/:id/status` | Staff | Transition status (`scheduled`, `in_progress`, `delayed`, `completed`, `cancelled`). Drivers/helpers restricted to assigned trips. |

**Example (`POST /transport/routes`):**
```json
{
  "name": "Uttara Express",
  "description": "Morning campus route",
  "color": "#0066d6",
  "stops": [
    { "name": "Uttara Sector 10", "lat": 23.8759, "lng": 90.3795, "type": "pickup", "offsetMin": 0 },
    { "name": "Main Campus", "lat": 23.8103, "lng": 90.4125, "type": "dropoff", "offsetMin": 35 }
  ]
}
```

**Example (`POST /transport/trips/:id/reschedule`):**
```json
{ "date": "2027-01-15", "time": "09:00", "reason": "Exam schedule change" }
```

**Example (`POST /transport/trips/:id/status`):**
```json
{ "status": "delayed", "delayMinutes": 20, "delayReason": "Heavy traffic near Mohakhali", "notify": true }
```

---

## 6. Driver & Helper Management & Attendance (`/staff`)

| Method | Endpoint | Role | Description |
| --- | --- | --- | --- |
| `GET` | `/staff/profiles` | Officer | List driver/conductor/helper profiles with computed `licenseStatus`. |
| `PUT` | `/staff/profiles/:userId` | Officer | Update license number, class, expiry, experience, availability, assigned bus, notes. |
| `GET` | `/staff/rosters` | Officer | List duty rosters (optional `?date=&staffId=`). |
| `POST` | `/staff/rosters` | Officer | Create a duty roster shift with overlap conflict detection. |
| `PUT` | `/staff/rosters/:id` | Officer | Update a duty roster shift. |
| `DELETE` | `/staff/rosters/:id` | Officer | Delete a duty roster shift. |
| `GET` | `/staff/my-trips` | Staff | List trips assigned to current driver/helper (or all for officer/admin). |
| `GET` | `/staff/my-roster` | Staff | List current staff member's duty roster shifts. |
| `GET` | `/staff/trips/:id/manifest` | Staff | Passenger manifest with boarding summary (`booked`, `boarded`, `absent`, `pending`). |
| `POST` | `/staff/trips/:id/attendance` | Staff | Check in rider by `userId` or active RFID `cardUid`. |

**Example (`PUT /staff/profiles/:userId`):**
```json
{
  "licenseNumber": "DL-40128",
  "licenseClass": "Heavy",
  "licenseExpiry": "2028-06-30",
  "experienceYears": 6,
  "availability": "available",
  "assignedBusId": "<busId>"
}
```

**Example (`POST /staff/trips/:id/attendance`):**
```json
{ "cardUid": "CARD01", "status": "boarded" }
```

---

## 7. Live Bus Tracking (`/tracking`)

| Method | Endpoint | Role | Description |
| --- | --- | --- | --- |
| `GET` | `/tracking/config` | Any Auth | Non-secret tracking config (`source`: `firebase-rtdb` or `local-api`, poll interval, tile URL). |
| `GET` | `/tracking/live` | Any Auth | All active tracked buses enriched with route & stop-by-stop ETAs (`?all=1` includes stopped). |
| `GET` | `/tracking/buses/:busId` | Any Auth | Single bus live location with cached backend OSRM next-stop ETA. |
| `POST` | `/tracking/update` | Staff | Push GPS coordinates (`busId`, `tripId`, `routeId`, `lat`, `lng`, `speedKmh`, `simulated`). Writes to Firebase RTDB when configured. Rate-limited. |
| `POST` | `/tracking/stop` | Staff | Mark live GPS broadcasting inactive for a bus. |

**Example (`POST /tracking/update`):**
```json
{ "busId": "<busId>", "tripId": "<tripId>", "lat": 23.8513, "lng": 90.4080, "speedKmh": 28 }
```

---

## 8. Cached OSRM Routing (`/routing`)

| Method | Endpoint | Role | Description |
| --- | --- | --- | --- |
| `GET` | `/routing/route/:routeId` | Any Auth | Cached OSRM road-snapped polyline, total distance (km), duration (min), and per-leg stats (fallback to straight line + Haversine if OSRM unavailable). |
| `POST` | `/routing/preview` | Officer | Preview cached OSRM geometry for unsaved waypoints (`{ "stops": [{ "lat": ..., "lng": ... }] }`). |
| `GET` | `/routing/eta` | Any Auth | Cached OSRM ETA & polyline between two points (`?lat=&lng=&destLat=&destLng=&speedKmh=`). |
| `GET` | `/routing/cache-stats` | Officer | View cache entry count, hits, misses, OSRM call count, fallbacks, and TTL settings. |
| `DELETE` | `/routing/cache` | Admin | Clear the in-memory OSRM route/ETA cache. |

**Example response (`GET /routing/route/:routeId`):**
```json
{
  "routeId": "...",
  "name": "Uttara Express",
  "color": "#0066d6",
  "coordinates": [[23.8759, 90.3795], [23.8103, 90.4125]],
  "distanceKm": 9.4,
  "durationMin": 22,
  "legs": [{ "distanceKm": 9.4, "durationMin": 22 }],
  "source": "osrm",
  "cached": true
}
```

---

## 9. Notifications, Announcements & FCM (`/notifications`)

| Method | Endpoint | Role | Description |
| --- | --- | --- | --- |
| `GET` | `/notifications` | Any Auth | Inbox filtered by role, direct target, booked trips, and subscribed routes + `unreadCount`. |
| `POST` | `/notifications/:id/read` | Any Auth | Mark a single notification as read. |
| `POST` | `/notifications/read-all` | Any Auth | Mark all visible notifications as read. |
| `POST` | `/notifications/fcm-token` | Any Auth | Register a device FCM token (`{ "token": "...", "platform": "web" }`). |
| `DELETE` | `/notifications/fcm-token` | Any Auth | Remove a registered FCM token. |
| `GET` | `/notifications/announcements` | Any Auth | List published announcements. |
| `POST` | `/notifications/announcements` | Officer | Publish an announcement (with optional FCM push). |
| `POST` | `/notifications/send` | Staff | Send delay/cancellation/route-change/general alert (drivers/helpers restricted to `delay` type). |
| `DELETE` | `/notifications/:id` | Officer | Delete a notification or announcement. |

**Example (`POST /notifications/send`):**
```json
{
  "type": "delay",
  "severity": "warning",
  "routeId": "<routeId>",
  "title": "Uttara Express Delayed",
  "message": "Delayed 15 minutes due to traffic.",
  "sendPush": true
}
```

---

## 10. Route Subscriptions (`/subscriptions`)

| Method | Endpoint | Role | Description |
| --- | --- | --- | --- |
| `GET` | `/subscriptions` | Any Auth | List current user's subscribed routes with upcoming trip counts. |
| `POST` | `/subscriptions` | Any Auth | Subscribe/update a preferred route & alert preferences. |
| `PATCH` | `/subscriptions/:routeId` | Any Auth | Update `preferredStop`, `notifyDelay`, `notifyCancel`, `notifyRouteChange`. |
| `DELETE` | `/subscriptions/:routeId` | Any Auth | Unsubscribe from a route. |

**Example (`POST /subscriptions`):**
```json
{
  "routeId": "<routeId>",
  "preferredStop": "Airport Gate",
  "notifyDelay": true,
  "notifyCancel": true,
  "notifyRouteChange": true
}
```

---

## 11. Analytics & Reports

| Method | Endpoint | Role | Description |
| --- | --- | --- | --- |
| `GET` | `/analytics/overview` | Officer | Route demand, occupancy %, utilization trend, peak departure hours, fleet breakdown, bus utilization (`?from=&to=&routeId=`). |
| `GET` | `/reports/preview` | Officer | JSON report preview (`?type=ridership|rosters|bookings|delays|fleet_summary&from=&to=&routeId=`). |
| `GET` | `/reports/export` | Officer | Download styled PDF or Excel workbook (`?type=...&format=pdf|xlsx&from=&to=&routeId=`). Rate-limited. |

---

## 12. Administration, Audit Logs & Backup (`/admin`)

All `/admin/*` endpoints require the **`admin`** role.

| Method | Endpoint | Role | Description |
| --- | --- | --- | --- |
| `GET` | `/admin/users` | Admin | List all user accounts (secrets stripped). |
| `POST` | `/admin/users` | Admin | Create user account in any role. |
| `PATCH` | `/admin/users/:id` | Admin | Update `role`, `active`, `longDistance`, `female` verification. |
| `GET` | `/admin/cards` | Admin | List linked RFID cards. |
| `POST` | `/admin/cards` | Admin | Link an RFID card UID to a University ID. |
| `POST` | `/admin/cards/:id/revoke` | Admin | Revoke an RFID card. |
| `GET` | `/admin/audit` | Admin | Searchable audit logs (`?q=&action=&category=&actor=&from=&to=&limit=`). |
| `GET` | `/admin/backup/stats` | Admin | Record counts per collection. |
| `GET` | `/admin/backup` | Admin | Full SHA-256 checksummed JSON snapshot (`?download=1` sets attachment header). |
| `POST` | `/admin/restore` | Admin | Restore snapshot (`mode`: `merge` or `replace`). Verifies checksum and prevents self-lockout. |
| `GET/POST/PUT/DELETE` | `/admin/{buses,routes,trips}` | Admin | Same CRUD operations as `/transport/*`. |
| `POST` | `/admin/trips/:id/reschedule` | Admin | Reschedule trip with conflict check and notifications. |
| `POST` | `/admin/trips/:id/status` | Admin | Update trip status with notifications. |

**Example (`POST /admin/restore`):**
```json
{
  "mode": "merge",
  "backup": { "app": "uniride", "version": 1, "checksum": "<sha256>", "data": { } }
}
```
