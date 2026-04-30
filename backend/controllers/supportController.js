const db = require('../config/db');
const nodemailer = require('nodemailer');

const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS }
});

// POST /api/support/ticket
exports.raiseTicket = async (req, res) => {
  try {
    const { name, email, subject, message } = req.body;
    if (!message) return res.status(400).json({ error: 'Message is required.' });

    const userId = req.user?.id || null;
    const ticketName = name || 'Anonymous';
    const ticketEmail = email || 'Not provided';
    const ticketSubject = subject || 'General Support';

    const [result] = await db.query(
      `INSERT INTO support_tickets (user_id, name, email, subject, message) VALUES (?,?,?,?,?)`,
      [userId, ticketName, ticketEmail, ticketSubject, message]
    );

    const ticketId = `TKT-${String(result.insertId).padStart(5, '0')}`;

    // Notify admins
    await transporter.sendMail({
      from: process.env.EMAIL_USER,
      to: 'acharyyaavipsa028@gmail.com, anutoshchatterjee247@gmail.com',
      subject: `[FINLIFE Support] ${ticketId} — ${ticketSubject}`,
      html: `
        <div style="font-family:sans-serif;max-width:600px;margin:auto">
          <h2 style="color:#6366f1">🎫 New Support Ticket</h2>
          <table style="width:100%;border-collapse:collapse">
            <tr><td style="padding:8px;color:#94a3b8">Ticket ID</td><td style="padding:8px;font-weight:700">${ticketId}</td></tr>
            <tr><td style="padding:8px;color:#94a3b8">Name</td><td style="padding:8px">${ticketName}</td></tr>
            <tr><td style="padding:8px;color:#94a3b8">Email</td><td style="padding:8px">${ticketEmail}</td></tr>
            <tr><td style="padding:8px;color:#94a3b8">Subject</td><td style="padding:8px">${ticketSubject}</td></tr>
            <tr><td style="padding:8px;color:#94a3b8">Message</td><td style="padding:8px">${message}</td></tr>
          </table>
        </div>
      `
    }).catch(() => {});

    // Confirm to user
    if (ticketEmail !== 'Not provided') {
      await transporter.sendMail({
        from: process.env.EMAIL_USER,
        to: ticketEmail,
        subject: `FINLIFE — Your ticket ${ticketId} has been received`,
        html: `
          <div style="font-family:sans-serif;max-width:500px;margin:auto;background:#1e293b;padding:30px;border-radius:12px;color:#e2e8f0">
            <h2 style="color:#6366f1">✅ Ticket Received</h2>
            <p>Hi ${ticketName},</p>
            <p>We've received your support request. Our team will get back to you within 24 hours.</p>
            <div style="background:#0f172a;border-radius:8px;padding:16px;margin:16px 0">
              <div style="color:#94a3b8;font-size:0.85rem">Ticket ID</div>
              <div style="font-size:1.2rem;font-weight:700;color:#6366f1">${ticketId}</div>
            </div>
            <p style="color:#94a3b8;font-size:0.85rem">Your message: "${message}"</p>
            <p style="color:#64748b;font-size:0.8rem;margin-top:20px">— FINLIFE Support Team</p>
          </div>
        `
      }).catch(() => {});
    }

    res.json({ message: 'Ticket raised successfully!', ticket_id: ticketId });
  } catch (err) { res.status(500).json({ error: err.message }); }
};
