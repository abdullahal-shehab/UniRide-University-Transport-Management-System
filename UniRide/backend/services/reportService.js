'use strict';
const PDFDocument = require('pdfkit');
const ExcelJS = require('exceljs');
const db = require('./db');
const store = require('./userStore');
const audit = require('./audit');
const v = require('../validators/common');

const REPORT_TYPES = ['ridership', 'rosters', 'bookings', 'delays', 'fleet_summary'];

async function buildDataset(type, { from, to, routeId } = {}) {
  const reportType = v.oneOf(type || 'ridership', REPORT_TYPES, 'report type');
  const [routes, buses, trips, bookings, users, rosters, staffProfiles] = await Promise.all([
    db.list('routes'),
    db.list('buses'),
    db.list('trips'),
    db.list('bookings'),
    store.list(),
    db.list('rosters'),
    db.list('staffProfiles')
  ]);

  const routeMap = new Map(routes.map((r) => [r.id, r]));
  const busMap = new Map(buses.map((b) => [b.id, b]));
  const userMap = new Map(users.map((u) => [u.id, u]));
  const profMap = new Map(staffProfiles.map((p) => [p.id, p]));

  const tripMatches = (t) =>
    (!from || t.date >= from) &&
    (!to || t.date <= to) &&
    (!routeId || t.routeId === routeId);

  if (reportType === 'ridership') {
    const filteredTrips = trips.filter(tripMatches).sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
    const rows = filteredTrips.map((t) => {
      const route = routeMap.get(t.routeId);
      const bus = busMap.get(t.busId);
      const booked = bookings.filter((b) => b.tripId === t.id && b.status === 'booked').length;
      const boarded = Object.values(t.attendance || {}).filter((a) => a && a.status === 'boarded').length;
      const capacity = bus?.capacity || 0;
      return {
        date: t.date,
        time: t.time,
        route: route?.name || '-',
        bus: bus?.name || '-',
        capacity,
        booked,
        boarded,
        occupancyPct: capacity > 0 ? Math.round((booked / capacity) * 100) : 0,
        status: t.status
      };
    });
    const totalBooked = rows.reduce((s, r) => s + r.booked, 0);
    const totalBoarded = rows.reduce((s, r) => s + r.boarded, 0);
    const totalCap = rows.reduce((s, r) => s + r.capacity, 0);
    return {
      title: 'Ridership Report',
      columns: [
        { key: 'date', label: 'Date', width: 68 },
        { key: 'time', label: 'Time', width: 42 },
        { key: 'route', label: 'Route', width: 120 },
        { key: 'bus', label: 'Bus', width: 72 },
        { key: 'capacity', label: 'Cap.', width: 40 },
        { key: 'booked', label: 'Booked', width: 48 },
        { key: 'boarded', label: 'Boarded', width: 52 },
        { key: 'occupancyPct', label: 'Occ. %', width: 48 },
        { key: 'status', label: 'Status', width: 68 }
      ],
      rows,
      summary: {
        trips: rows.length,
        totalCapacity: totalCap,
        totalBooked,
        totalBoarded,
        avgOccupancyPct: totalCap > 0 ? Math.round((totalBooked / totalCap) * 100) : 0
      }
    };
  }

  if (reportType === 'rosters') {
    const rows = rosters
      .filter((r) => (!from || r.date >= from) && (!to || r.date <= to) && (!routeId || r.routeId === routeId))
      .sort((a, b) => `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`))
      .map((r) => {
        const staff = userMap.get(r.staffId);
        const prof = profMap.get(r.staffId);
        return {
          date: r.date,
          shift: r.shift,
          time: `${r.startTime}-${r.endTime}`,
          staff: staff ? `${staff.firstName} ${staff.lastName}` : '-',
          role: r.role,
          license: prof?.licenseNumber || '-',
          bus: r.busId ? busMap.get(r.busId)?.name || '-' : '-',
          route: r.routeId ? routeMap.get(r.routeId)?.name || '-' : '-',
          status: r.status
        };
      });
    return {
      title: 'Driver & Helper Duty Roster Report',
      columns: [
        { key: 'date', label: 'Date', width: 66 },
        { key: 'shift', label: 'Shift', width: 62 },
        { key: 'time', label: 'Hours', width: 68 },
        { key: 'staff', label: 'Staff', width: 96 },
        { key: 'role', label: 'Role', width: 56 },
        { key: 'license', label: 'License', width: 64 },
        { key: 'bus', label: 'Bus', width: 54 },
        { key: 'route', label: 'Route', width: 72 },
        { key: 'status', label: 'Status', width: 58 }
      ],
      rows,
      summary: {
        entries: rows.length,
        completed: rows.filter((r) => r.status === 'completed').length,
        absent: rows.filter((r) => r.status === 'absent').length
      }
    };
  }

  if (reportType === 'bookings') {
    const tripMap = new Map(trips.map((t) => [t.id, t]));
    const rows = bookings
      .filter((b) => {
        const t = tripMap.get(b.tripId);
        return t && tripMatches(t);
      })
      .map((b) => {
        const t = tripMap.get(b.tripId);
        const u = userMap.get(b.userId);
        return {
          date: t?.date || '-',
          time: t?.time || '-',
          route: routeMap.get(t?.routeId)?.name || '-',
          bus: busMap.get(t?.busId)?.name || '-',
          seat: b.seat,
          riderId: u?.studentId || '-',
          rider: u ? `${u.firstName} ${u.lastName}` : '-',
          role: u?.role || '-',
          status: b.status
        };
      })
      .sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`));
    return {
      title: 'Bookings Report',
      columns: [
        { key: 'date', label: 'Date', width: 64 },
        { key: 'time', label: 'Time', width: 42 },
        { key: 'route', label: 'Route', width: 102 },
        { key: 'bus', label: 'Bus', width: 58 },
        { key: 'seat', label: 'Seat', width: 34 },
        { key: 'riderId', label: 'ID', width: 72 },
        { key: 'rider', label: 'Rider', width: 96 },
        { key: 'role', label: 'Role', width: 48 },
        { key: 'status', label: 'Status', width: 54 }
      ],
      rows,
      summary: {
        total: rows.length,
        active: rows.filter((r) => r.status === 'booked').length,
        cancelled: rows.filter((r) => r.status !== 'booked').length
      }
    };
  }

  if (reportType === 'delays') {
    const rows = trips
      .filter((t) => tripMatches(t) && (t.status === 'delayed' || t.status === 'cancelled' || (t.delayMinutes || 0) > 0))
      .sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`))
      .map((t) => ({
        date: t.date,
        time: t.time,
        route: routeMap.get(t.routeId)?.name || '-',
        bus: busMap.get(t.busId)?.name || '-',
        status: t.status,
        delayMinutes: t.delayMinutes || 0,
        reason: t.delayReason || '-'
      }));
    return {
      title: 'Delays & Cancellations Report',
      columns: [
        { key: 'date', label: 'Date', width: 68 },
        { key: 'time', label: 'Time', width: 46 },
        { key: 'route', label: 'Route', width: 120 },
        { key: 'bus', label: 'Bus', width: 72 },
        { key: 'status', label: 'Status', width: 66 },
        { key: 'delayMinutes', label: 'Delay (m)', width: 58 },
        { key: 'reason', label: 'Reason', width: 140 }
      ],
      rows,
      summary: {
        incidents: rows.length,
        delayed: rows.filter((r) => r.status === 'delayed' || r.delayMinutes > 0).length,
        cancelled: rows.filter((r) => r.status === 'cancelled').length,
        totalDelayMinutes: rows.reduce((s, r) => s + Number(r.delayMinutes || 0), 0)
      }
    };
  }

  // fleet_summary
  const rows = buses.map((b) => {
    const bTrips = trips.filter((t) => t.busId === b.id && tripMatches(t));
    const bTripIds = new Set(bTrips.map((t) => t.id));
    const booked = bookings.filter((bk) => bk.status === 'booked' && bTripIds.has(bk.tripId)).length;
    const cap = bTrips.filter((t) => t.status !== 'cancelled').length * (b.capacity || 0);
    return {
      name: b.name,
      fleet: b.fleet,
      capacity: b.capacity,
      femaleOnly: b.femaleOnly ? 'Yes' : 'No',
      trips: bTrips.length,
      booked,
      utilizationPct: cap > 0 ? Math.round((booked / cap) * 100) : 0
    };
  });
  return {
    title: 'Fleet Summary Report',
    columns: [
      { key: 'name', label: 'Bus', width: 100 },
      { key: 'fleet', label: 'Fleet', width: 70 },
      { key: 'capacity', label: 'Capacity', width: 64 },
      { key: 'femaleOnly', label: 'Female Only', width: 76 },
      { key: 'trips', label: 'Trips', width: 58 },
      { key: 'booked', label: 'Bookings', width: 68 },
      { key: 'utilizationPct', label: 'Utilization %', width: 84 }
    ],
    rows,
    summary: {
      buses: rows.length,
      totalTrips: rows.reduce((s, r) => s + r.trips, 0),
      totalBooked: rows.reduce((s, r) => s + r.booked, 0)
    }
  };
}

function generatePdfBuffer(dataset, filters = {}) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    // Header
    doc.rect(0, 0, doc.page.width, 64).fill('#0066d6');
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(18).text(`UniRide — ${dataset.title}`, 36, 18);
    doc.font('Helvetica').fontSize(9).text(
      `Generated: ${new Date().toLocaleString()}   |   Range: ${filters.from || 'All'} to ${filters.to || 'All'}`,
      36, 42
    );

    // Summary row
    let y = 80;
    doc.fillColor('#1d1d1f').font('Helvetica-Bold').fontSize(10).text('Summary', 36, y);
    y += 16;
    doc.font('Helvetica').fontSize(9).fillColor('#3a3a3c');
    const summaryText = Object.entries(dataset.summary || {})
      .map(([k, val]) => `${k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase())}: ${val}`)
      .join('    ·    ');
    doc.text(summaryText || 'No summary metrics', 36, y);
    y += 22;

    // Scale column widths to fill landscape page
    const rawTotal = dataset.columns.reduce((s, c) => s + (c.width || 70), 0);
    const cols = dataset.columns.map((c) => ({ ...c, w: ((c.width || 70) / rawTotal) * pageWidth }));

    const drawHeader = () => {
      let x = 36;
      doc.rect(36, y, pageWidth, 22).fill('#f2f2f7');
      doc.fillColor('#1d1d1f').font('Helvetica-Bold').fontSize(8.5);
      cols.forEach((c) => {
        doc.text(c.label, x + 4, y + 6, { width: c.w - 8, ellipsis: true, lineBreak: false });
        x += c.w;
      });
      y += 22;
    };

    drawHeader();
    doc.font('Helvetica').fontSize(8.5);

    if (!dataset.rows.length) {
      doc.fillColor('#6e6e73').text('No matching records found for the selected filters.', 40, y + 10);
    } else {
      dataset.rows.forEach((row, idx) => {
        if (y > doc.page.height - 60) {
          doc.addPage();
          y = 40;
          drawHeader();
          doc.font('Helvetica').fontSize(8.5);
        }
        if (idx % 2 === 1) doc.rect(36, y, pageWidth, 18).fill('#fafafa');
        let x = 36;
        doc.fillColor('#1d1d1f');
        cols.forEach((c) => {
          doc.text(String(row[c.key] ?? '-'), x + 4, y + 5, { width: c.w - 8, ellipsis: true, lineBreak: false });
          x += c.w;
        });
        doc.moveTo(36, y + 18).lineTo(36 + pageWidth, y + 18).strokeColor('#e5e5ea').lineWidth(0.5).stroke();
        y += 18;
      });
    }

    // Footer
    doc.fontSize(8).fillColor('#6e6e73').text(
      'UniRide University Transport Management System',
      36, doc.page.height - 28,
      { align: 'center', width: pageWidth }
    );
    doc.end();
  });
}

async function generateExcelBuffer(dataset, filters = {}) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'UniRide';
  wb.created = new Date();

  const sheet = wb.addWorksheet(dataset.title.slice(0, 31));
  sheet.addRow([`UniRide — ${dataset.title}`]);
  sheet.getRow(1).font = { bold: true, size: 14, color: { argb: 'FF0066D6' } };
  sheet.addRow([`Generated: ${new Date().toISOString()} | Range: ${filters.from || 'All'} to ${filters.to || 'All'}`]);
  sheet.getRow(2).font = { italic: true, size: 10, color: { argb: 'FF6E6E73' } };
  sheet.addRow([]);

  const headerRow = sheet.addRow(dataset.columns.map((c) => c.label));
  headerRow.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0066D6' } };
    cell.alignment = { vertical: 'middle', horizontal: 'left' };
  });
  headerRow.height = 22;

  dataset.rows.forEach((row) => {
    sheet.addRow(dataset.columns.map((c) => row[c.key] ?? ''));
  });

  // Auto-size columns
  dataset.columns.forEach((c, idx) => {
    const col = sheet.getColumn(idx + 1);
    const maxLen = Math.max(
      c.label.length,
      ...dataset.rows.map((r) => String(r[c.key] ?? '').length)
    );
    col.width = Math.min(Math.max(maxLen + 3, 12), 42);
  });

  // Summary sheet
  const sumSheet = wb.addWorksheet('Summary');
  sumSheet.addRow(['Metric', 'Value']);
  sumSheet.getRow(1).font = { bold: true };
  Object.entries(dataset.summary || {}).forEach(([k, val]) => {
    sumSheet.addRow([k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()), val]);
  });
  sumSheet.getColumn(1).width = 28;
  sumSheet.getColumn(2).width = 18;

  return wb.xlsx.writeBuffer();
}

async function exportReport(actor, { type, format = 'pdf', from, to, routeId } = {}) {
  const fmt = v.oneOf(format, ['pdf', 'xlsx'], 'export format');
  const dataset = await buildDataset(type, { from, to, routeId });
  await audit.record(actor, 'report.export', `${type}.${fmt}`, `rows=${dataset.rows.length}`);
  const stamp = new Date().toISOString().slice(0, 10);
  if (fmt === 'pdf') {
    const buffer = await generatePdfBuffer(dataset, { from, to, routeId });
    return {
      filename: `uniride-${type}-${stamp}.pdf`,
      contentType: 'application/pdf',
      buffer
    };
  }
  const buffer = await generateExcelBuffer(dataset, { from, to, routeId });
  return {
    filename: `uniride-${type}-${stamp}.xlsx`,
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(buffer)
  };
}

module.exports = { REPORT_TYPES, buildDataset, exportReport };
