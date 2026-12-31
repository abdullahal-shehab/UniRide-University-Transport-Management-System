'use strict';
// PDF tickets and PDF / Excel reports
const PDFDocument = require('pdfkit');
const ExcelJS = require('exceljs');
const db = require('./db');
const ops = require('./operations');
const HttpError = require('../utils/HttpError');

async function rows(type) {
  const trips = await ops.tripList();
  if (type === 'ridership') {
    return { title: 'Ridership', heads: ['Date', 'Time', 'Route', 'Bus', 'Seats', 'Booked', 'Boarded', 'Status'],
      rows: trips.map((t) => [t.date, t.time, t.route, t.bus, t.capacity, t.booked, t.boarded, t.status]) };
  }
  if (type === 'rosters') {
    return { title: 'Duty Rosters', heads: ['Date', 'Time', 'Route', 'Bus', 'Driver', 'Conductor', 'Status'],
      rows: trips.map((t) => [t.date, t.time, t.route, t.bus, t.driver, t.conductor, t.status]) };
  }
  if (type === 'bookings') {
    const users = new Map((await db.list('users')).map((u) => [u.id, u]));
    const list = (await db.list('bookings')).map((b) => {
      const t = trips.find((x) => x.id === b.tripId) || {};
      return [t.date || '-', t.time || '-', t.route || '-', users.get(b.userId)?.studentId || '-', b.seat, b.status, b.boardedAt ? 'Yes' : 'No'];
    }).sort((a, b) => `${a[0]} ${a[1]}`.localeCompare(`${b[0]} ${b[1]}`));
    return { title: 'Bookings', heads: ['Date', 'Time', 'Route', 'University ID', 'Seat', 'Status', 'Boarded'], rows: list };
  }
  throw new HttpError(404, 'Report not found.');
}

function pdf(res, name, draw) {
  res.attachment(name);
  const doc = new PDFDocument({ size: 'A4', margin: 40 });
  doc.pipe(res);
  draw(doc);
  doc.end();
}

async function report(res, type, format) {
  const data = await rows(type);
  if (format === 'xlsx') {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet(data.title);
    sheet.addRow(data.heads).font = { bold: true };
    data.rows.forEach((r) => sheet.addRow(r));
    sheet.columns.forEach((c) => { c.width = 18; });
    res.attachment(`uniride-${type}.xlsx`);
    await book.xlsx.write(res);
    return res.end();
  }
  if (format !== 'pdf') throw new HttpError(404, 'Report not found.');
  pdf(res, `uniride-${type}.pdf`, (doc) => {
    doc.fontSize(18).text(`UniRide: ${data.title}`).moveDown();
    const width = 515 / data.heads.length;
    const line = (cells, font) => {
      doc.font(font).fontSize(8);
      const height = Math.max(...cells.map((c) => doc.heightOfString(String(c), { width: width - 6 }))) + 6;
      if (doc.y + height > 800) doc.addPage();
      const y = doc.y;
      cells.forEach((c, i) => doc.text(String(c), 40 + i * width, y, { width: width - 6 }));
      doc.x = 40;
      doc.y = y + height;
    };
    line(data.heads, 'Helvetica-Bold');
    data.rows.forEach((r) => line(r, 'Helvetica'));
  });
}

async function ticket(res, user, bookingId) {
  const booking = await db.get('bookings', String(bookingId));
  if (!booking || booking.userId !== user.id) throw new HttpError(404, 'Booking not found.');
  const trip = (await ops.tripList()).find((t) => t.id === booking.tripId);
  if (!trip || booking.status !== 'booked' || trip.status !== 'scheduled') throw new HttpError(400, 'This booking is no longer valid.');
  pdf(res, 'uniride-ticket.pdf', (doc) => {
    doc.fontSize(22).text('UniRide Ticket').moveDown();
    [['Name', `${user.firstName} ${user.lastName}`], ['University ID', user.studentId], ['Route', trip.route], ['Bus', trip.bus],
      ['Date', trip.date], ['Time', trip.time], ['Seat', booking.seat], ['Booking', booking.id]]
      .forEach(([label, value]) => doc.fontSize(12).text(`${label}: ${value}`).moveDown(0.4));
  });
}

module.exports = { report, ticket };
