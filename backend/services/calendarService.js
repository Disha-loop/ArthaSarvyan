'use strict';
/**
 * FINLIFE — Calendar Event Detection & Expense Prediction Service
 *
 * Mock Google Calendar integration.
 * Maps event types to expected expense categories and budget ranges.
 */

// ─── Event → Expense mapping ──────────────────────────────────────────────────
const EVENT_EXPENSE_MAP = {
  wedding: {
    categories:    ['gift', 'shopping', 'transport', 'food'],
    budget_range:  { min: 5000,  max: 50000 },
    lead_days:     30,
    description:   'Weddings typically involve gifts, new clothes, travel, and dining.',
  },
  birthday: {
    categories:    ['gift', 'food', 'entertainment'],
    budget_range:  { min: 500,   max: 5000 },
    lead_days:     7,
    description:   'Birthday celebrations involve gifts, dining out, and entertainment.',
  },
  anniversary: {
    categories:    ['gift', 'food', 'entertainment', 'shopping'],
    budget_range:  { min: 1000,  max: 10000 },
    lead_days:     7,
    description:   'Anniversaries involve gifts, special dining, and experiences.',
  },
  festival: {
    categories:    ['shopping', 'food', 'gift', 'entertainment'],
    budget_range:  { min: 2000,  max: 20000 },
    lead_days:     14,
    description:   'Festivals involve shopping, sweets, gifts, and celebrations.',
  },
  trip: {
    categories:    ['transport', 'food', 'entertainment', 'shopping'],
    budget_range:  { min: 5000,  max: 100000 },
    lead_days:     30,
    description:   'Trips involve travel, accommodation, food, and activities.',
  },
  housewarming: {
    categories:    ['gift', 'shopping', 'food'],
    budget_range:  { min: 2000,  max: 15000 },
    lead_days:     7,
    description:   'Housewarmings involve gifts and dining.',
  },
  baby_shower: {
    categories:    ['gift', 'shopping', 'food'],
    budget_range:  { min: 1000,  max: 8000 },
    lead_days:     14,
    description:   'Baby showers involve gifts and celebrations.',
  },
  other: {
    categories:    ['food', 'entertainment'],
    budget_range:  { min: 500,   max: 5000 },
    lead_days:     3,
    description:   'General event expenses.',
  },
};

// ─── Mock Google Calendar events ─────────────────────────────────────────────
// In production: replace with real Google Calendar API call
const MOCK_CALENDAR_EVENTS = [
  {
    external_id:  'gcal_001',
    title:        "Rahul's Wedding",
    event_type:   'wedding',
    event_date:   (() => { const d = new Date(); d.setDate(d.getDate() + 20); return d.toISOString().split('T')[0]; })(),
    location:     'Mumbai',
    description:  'Wedding ceremony and reception',
  },
  {
    external_id:  'gcal_002',
    title:        "Mom's Birthday",
    event_type:   'birthday',
    event_date:   (() => { const d = new Date(); d.setDate(d.getDate() + 5); return d.toISOString().split('T')[0]; })(),
    location:     null,
    description:  'Birthday celebration',
  },
  {
    external_id:  'gcal_003',
    title:        'Goa Trip',
    event_type:   'trip',
    event_date:   (() => { const d = new Date(); d.setDate(d.getDate() + 45); return d.toISOString().split('T')[0]; })(),
    location:     'Goa',
    description:  '4-day trip with friends',
  },
  {
    external_id:  'gcal_004',
    title:        'Diwali Celebration',
    event_type:   'festival',
    event_date:   (() => { const d = new Date(); d.setDate(d.getDate() + 60); return d.toISOString().split('T')[0]; })(),
    location:     null,
    description:  'Diwali festival',
  },
];

/**
 * Fetch events from calendar (mock).
 * In production: call Google Calendar API with OAuth token.
 */
const fetchCalendarEvents = async (userId, accessToken = null) => {
  // Simulate API latency
  await new Promise(r => setTimeout(r, 50));
  // In production:
  // const response = await axios.get('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
  //   headers: { Authorization: `Bearer ${accessToken}` },
  //   params: { timeMin: new Date().toISOString(), maxResults: 50, singleEvents: true, orderBy: 'startTime' }
  // });
  // return response.data.items.map(item => ({ external_id: item.id, title: item.summary, ... }));
  return MOCK_CALENDAR_EVENTS;
};

/**
 * Detect event type from title/description keywords.
 */
const detectEventType = (title, description = '') => {
  const text = `${title} ${description}`.toLowerCase();
  if (text.match(/wedding|marriage|shaadi|vivah/))          return 'wedding';
  if (text.match(/birthday|bday|born|janmdin/))             return 'birthday';
  if (text.match(/anniversary|anniv/))                      return 'anniversary';
  if (text.match(/diwali|holi|eid|christmas|navratri|puja|festival/)) return 'festival';
  if (text.match(/trip|travel|vacation|holiday|tour/))      return 'trip';
  if (text.match(/housewarming|griha|new home/))            return 'housewarming';
  if (text.match(/baby shower|baby|newborn/))               return 'baby_shower';
  return 'other';
};

/**
 * Generate expense prediction for an event.
 */
const predictExpenses = (event, monthlyIncome = 0) => {
  const mapping = EVENT_EXPENSE_MAP[event.event_type] || EVENT_EXPENSE_MAP.other;
  const daysUntil = Math.ceil((new Date(event.event_date) - new Date()) / 86400000);

  // Scale budget suggestion to income (cap at 10% of monthly income per event)
  const incomeCap = monthlyIncome > 0 ? monthlyIncome * 0.10 : mapping.budget_range.max;
  const suggestedBudget = Math.min(
    Math.round((mapping.budget_range.min + mapping.budget_range.max) / 2),
    incomeCap
  );

  return {
    event_id:         event.id || null,
    event_title:      event.title,
    event_type:       event.event_type,
    event_date:       event.event_date,
    days_until:       daysUntil,
    predicted_categories: mapping.categories,
    budget_range:     mapping.budget_range,
    suggested_budget: suggestedBudget,
    description:      mapping.description,
    alert_level:      daysUntil <= 7 ? 'critical' : daysUntil <= 14 ? 'high' : 'medium',
    should_alert:     daysUntil <= mapping.lead_days,
  };
};

module.exports = { fetchCalendarEvents, detectEventType, predictExpenses, EVENT_EXPENSE_MAP };
