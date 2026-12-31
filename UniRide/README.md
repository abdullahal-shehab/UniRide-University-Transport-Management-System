# UniRide - University Transport Management System

**Smarter Campus Travel, Connected Everywhere.**

UniRide is a university transport management platform that brings real-time bus tracking, seat booking, route management and analytics into one system for students, faculty and transport staff.

- **Live site:** https://abdullahal-shehab.github.io/UniRide-University-Transport-Management-System/
- **Repository:** https://github.com/abdullahal-shehab/UniRide-University-Transport-Management-System

## Features

| Module | Description |
| --- | --- |
| Student & Faculty Management | Registration, profiles, roles, booking history, account status |
| Bus Booking & Seat Management | Interactive seat maps, real-time availability, cancellations, PDF tickets |
| Trip & Schedule Management | Create, edit and reschedule trips with conflict detection |
| Transport Officer Dashboard | Bus count, active trips, occupancy, attendance, announcements |
| Driver & Helper Management | Profiles, licenses, duty rosters, trip assignments |
| Route & Stop Management | Routes, stops, pickup/drop-off points, map visualization |
| Live Bus Tracking | Driver GPS via Firebase Realtime Database, Leaflet maps, ETA |
| Bus Delay Notifications | Delay, cancellation and route-change alerts (in-app and FCM) |
| Transport Analytics | Route demand, occupancy, utilization trends with Chart.js |
| Route Subscription | Save preferred routes and receive route-specific alerts |
| Reports & Export | PDF and Excel reports for ridership, rosters and bookings |
| Security & Administration | Role-based access, audit logs, rate limiting, backup/restore |

## User Roles

Student, Faculty, Transport Officer, Driver, Helper and Administrator, each with a dedicated dashboard.

## Tech Stack

- **Frontend:** HTML, CSS, JavaScript, Leaflet, Chart.js
- **Backend:** Node.js, Express
- **Database & Services:** Firebase (Auth, Firestore, Realtime Database, Cloud Messaging)
- **Routing:** OSRM and OpenStreetMap
- **Platforms:** Web, Windows desktop (Electron), Android

## Project Structure

```
UniRide/
├── android/          # Android app
├── backend/
│   ├── config/       # Firebase and app configuration
│   ├── controllers/
│   ├── middleware/
│   ├── routes/
│   ├── services/
│   ├── utils/
│   └── validators/
├── desktop/          # Electron desktop app
├── docs/             # Project documentation
├── frontend/
│   ├── admin/        # Administrator dashboard
│   ├── staff/        # Officer, driver and helper dashboards
│   ├── student/      # Student and faculty dashboards
│   ├── assets/
│   ├── css/
│   ├── js/
│   ├── index.html    # Landing page
│   └── login.html    # Sign in / register
├── postman/          # API collections
├── .env.example
├── .gitignore
└── package.json
```

## Getting Started

### Prerequisites

- Node.js 18 or newer
- A Firebase project

### Setup

```bash
# 1. Clone the repository
git clone https://github.com/abdullahal-shehab/UniRide-University-Transport-Management-System.git
cd UniRide-University-Transport-Management-System/UniRide

# 2. Create your environment file
cp .env.example .env
# Fill in your Firebase credentials and a JWT secret (32+ characters)

# 3. Install dependencies
npm run install:all

# 4. Create the first administrator
npm run create-admin --prefix backend

# 5. Start backend and frontend
npm run dev
```

- Frontend: http://localhost:3000
- Backend API: http://localhost:3001/api/v1

> Never commit `.env` or your Firebase service account JSON. Both are already listed in `.gitignore`.

## Project Status

The web and desktop features are built as a prototype. RFID card numbers are typed in and bus movement can be simulated, because there is no hardware. Alerts are shown inside the app; push notifications (FCM) and the Android app are not built yet.

## Windows app

GitHub builds the installer on every push: open **Actions → Windows installer**, pick the latest run and download **UniRide-Windows-Setup**.

To connect the installed app to Firebase, put your `.env` file and `firebase-service-account.json` in `%APPDATA%\UniRide`, then restart UniRide. The service account key gives full access to the database, so only put it on computers you control.

## Team

| Name | ID |
| --- | --- |
| Sarkar Rafia Tasnim Ripa | 2023100000384 |
| Mst. Rubiya Nusrat Riya | 2023100000382 |
| Farjana Binte Anis | 2023200000101 |
| Abdullah Al Shehab | 2023200000471 |

## License

MIT

## Development Log

### 28 December 2026 (Day 1)

- Added the Node.js and Express backend
- Added register, login and profile APIs with rate limiting
- Added local file storage for use before Firebase is set up
- Wrote the Firebase Auth and Firestore connection (not tested yet)
- Added the Electron desktop app (opened on macOS; Windows not tested yet)
- Added student, staff and admin dashboard shells
- Added an automated register and login test (passing)
- Connected Firebase Authentication and Firestore, and confirmed registration saves to both

### 29 December 2026 (Day 2)

- Sign in with University ID or email
- Added server-side role checks for student, faculty, driver, conductor and admin
- Added profile editing and password change (older sessions are signed out)
- Added admin screens for users, RFID cards, buses, routes, trips and the audit log
- Added the create-admin command
- Prototype note: there is no RFID or GPS hardware, so card numbers are typed in
- Added automated tests (2 passing with local storage; Firebase not tested yet)
- Added the new UniRide school bus logo to the website, dashboards and desktop app
- Added page, card, button and loading animations (turned off when reduced motion is preferred)
- Restyled the screens with an Apple-inspired interface (system font, frosted sidebar, segmented sign-in tabs)

### 31 December 2026 (Day 3)

- Added seat booking for students and faculty: upcoming trips, seat map, book, cancel and My Bookings
- Two riders cannot take the same seat, and one rider gets one seat per trip
- Reserved seats are held for long-distance students until the release cutoff
- Student and faculty buses are kept separate; female-only buses need office verification
- Trips and buses with bookings cannot be changed in ways that break those bookings
- Added an automated booking test (local storage)

### 31 December 2026 (remaining features)

- Added the driver duty roster, delay reports and location sharing with a trip simulation
- Added conductor boarding by typed card number or University ID
- Added live tracking on a Leaflet map with a rough arrival time
- Added notifications, announcements and route subscriptions
- Added the transport officer dashboard, driver and helper licences, and analytics charts
- Added PDF tickets and PDF and Excel reports
- Added admin backup and restore
- Added the Windows installer build

