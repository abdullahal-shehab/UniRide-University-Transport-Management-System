'use strict';
// Optional demo data seeder for local testing: npm run seed-demo
const config = require('../config');
const store = require('../services/userStore');
const admin = require('../services/adminService');
const staff = require('../services/staffService');
const bookings = require('../services/bookingService');
const subs = require('../services/subscriptionService');
const notifications = require('../services/notificationService');
const tracking = require('../services/trackingService');

async function ensureUser(profile) {
  const existing = (await store.list()).find((u) => u.studentId.toLowerCase() === profile.studentId.toLowerCase());
  if (existing) return existing;
  return store.create(profile);
}

(async () => {
  console.log(`Seeding demo data into ${config.firebase.enabled ? 'Firebase' : 'local files'}...`);

  const adminUser = await ensureUser({ role: 'admin', firstName: 'Admin', lastName: 'UniRide', email: 'admin@uniride.edu', studentId: 'ADM-001', password: 'password123' });
  const officer = await ensureUser({ role: 'transport_officer', firstName: 'Tariq', lastName: 'Rahman', email: 'officer@uniride.edu', studentId: 'OFF-001', password: 'password123' });
  const driver1 = await ensureUser({ role: 'driver', firstName: 'Kamal', lastName: 'Hossain', email: 'driver1@uniride.edu', studentId: 'DRV-001', password: 'password123' });
  const driver2 = await ensureUser({ role: 'driver', firstName: 'Rafiq', lastName: 'Islam', email: 'driver2@uniride.edu', studentId: 'DRV-002', password: 'password123' });
  const helper1 = await ensureUser({ role: 'helper', firstName: 'Sajib', lastName: 'Mia', email: 'helper1@uniride.edu', studentId: 'HLP-001', password: 'password123' });
  const student1 = await ensureUser({ role: 'student', firstName: 'Ayesha', lastName: 'Karim', email: 'ayesha@uniride.edu', studentId: 'STU-001', password: 'password123' });
  await ensureUser({ role: 'faculty', firstName: 'Dr. Nabila', lastName: 'Ahmed', email: 'nabila@uniride.edu', studentId: 'FAC-001', password: 'password123' });

  const r1 = await admin.save(officer, 'routes', null, {
    name: 'Uttara → Campus Express',
    description: 'Morning pickup route via Airport Road',
    color: '#0066d6',
    stops: [
      { name: 'Uttara House Building', lat: 23.8759, lng: 90.3795, type: 'pickup', offsetMin: 0 },
      { name: 'Airport Gate', lat: 23.8513, lng: 90.4080, type: 'both', offsetMin: 15 },
      { name: 'Banani Overpass', lat: 23.7937, lng: 90.4066, type: 'pickup', offsetMin: 28 },
      { name: 'Main Campus Gate', lat: 23.7772, lng: 90.4057, type: 'dropoff', offsetMin: 40 }
    ]
  });

  const r2 = await admin.save(officer, 'routes', null, {
    name: 'Dhanmondi → Campus Loop',
    description: 'Direct shuttle for Dhanmondi & Farmgate',
    color: '#34c759',
    stops: [
      { name: 'Dhanmondi 27', lat: 23.7561, lng: 90.3742, type: 'pickup', offsetMin: 0 },
      { name: 'Farmgate', lat: 23.7565, lng: 90.3897, type: 'both', offsetMin: 12 },
      { name: 'Main Campus Gate', lat: 23.7772, lng: 90.4057, type: 'dropoff', offsetMin: 30 }
    ]
  });

  const b1 = await admin.save(officer, 'buses', null, { name: 'UniRide-01', fleet: 'student', capacity: 36, plateNumber: 'DM-BA-11-2045' });
  const b2 = await admin.save(officer, 'buses', null, { name: 'UniRide-02', fleet: 'student', capacity: 28, plateNumber: 'DM-BA-11-3318' });

  const soon = new Date(Date.now() + 18 * 86400000).toISOString().slice(0, 10);
  const nextYr = new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10);
  await staff.upsertStaffProfile(officer, driver1.id, { licenseNumber: 'DL-40128', licenseClass: 'Heavy', licenseExpiry: nextYr, experienceYears: 8, assignedBusId: b1.id });
  await staff.upsertStaffProfile(officer, driver2.id, { licenseNumber: 'DL-55190', licenseClass: 'Heavy', licenseExpiry: soon, experienceYears: 5, assignedBusId: b2.id });
  await staff.upsertStaffProfile(officer, helper1.id, { licenseNumber: '', licenseClass: '', availability: 'available', assignedBusId: b1.id });

  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const t1 = await admin.save(officer, 'trips', null, {
    routeId: r1.id, busId: b1.id, driverId: driver1.id, conductorId: helper1.id,
    date: tomorrow, time: '08:00', durationMinutes: 60, reservedSeats: 4, releaseCutoff: 30
  });
  await admin.save(officer, 'trips', null, {
    routeId: r2.id, busId: b2.id, driverId: driver2.id, conductorId: helper1.id,
    date: tomorrow, time: '09:30', durationMinutes: 60, reservedSeats: 2, releaseCutoff: 30
  });

  await staff.saveRoster(officer, null, {
    staffId: driver1.id, date: tomorrow, shift: 'morning', startTime: '07:00', endTime: '14:00', busId: b1.id, routeId: r1.id
  });

  await bookings.book(student1, t1.id, { seat: 6 });
  await subs.subscribe(student1, { routeId: r1.id, preferredStop: 'Airport Gate' });
  await tracking.updateLocation(driver1, { busId: b1.id, tripId: t1.id, routeId: r1.id, lat: 23.8513, lng: 90.4080, speedKmh: 28, simulated: true });
  await notifications.createAlert(adminUser, {
    type: 'announcement',
    title: 'Welcome to UniRide',
    message: 'Demo routes, buses, trips, and live GPS simulation are ready. Sign in as OFF-001 (officer), ADM-001 (admin), DRV-001 (driver), HLP-001 (helper), or STU-001 (student) with password "password123".'
  });

  console.log('Done! Demo accounts (all passwords: password123):');
  console.log('  Admin:   ADM-001');
  console.log('  Officer: OFF-001');
  console.log('  Driver:  DRV-001');
  console.log('  Helper:  HLP-001');
  console.log('  Student: STU-001');
  console.log('  Faculty: FAC-001');
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
