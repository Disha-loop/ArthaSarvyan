/**
 * Minimal job logger — consistent prefix format for all cron jobs.
 * Output goes to stdout/stderr so it's visible in PM2, Docker, etc.
 */

const pad = (n) => String(n).padStart(2, '0');

const timestamp = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};

exports.info  = (job, msg) => console.log(`[${timestamp()}] [${job}] ${msg}`);
exports.error = (job, msg) => console.error(`[${timestamp()}] [${job}] ERROR: ${msg}`);
exports.warn  = (job, msg) => console.warn(`[${timestamp()}] [${job}] WARN: ${msg}`);
