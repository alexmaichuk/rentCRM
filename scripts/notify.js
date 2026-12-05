const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY;
const BOT_TOKEN = process.env.TG_BOT_TOKEN;
const CHAT_ID = process.env.TG_CHAT_ID;

function getKyivDate() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Kyiv',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
}

async function sendMessage(chatId, text) {
  const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text
    })
  });

  const data = await res.json();
  if (!data.ok) {
    throw new Error(`Telegram API error: ${JSON.stringify(data)}`);
  }
}

async function fetchJson(url, headers) {
  const res = await fetch(url, { headers });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Request failed (${res.status}) for ${url}: ${body}`);
  }
  return res.json();
}

async function main() {
  if (!SUPABASE_URL || !SUPABASE_KEY || !BOT_TOKEN || !CHAT_ID) {
    throw new Error(
      'Missing secrets. Required: SUPABASE_URL, SUPABASE_SERVICE_KEY, TG_BOT_TOKEN, TG_CHAT_ID'
    );
  }

  const headers = {
    apikey: SUPABASE_KEY,
    Authorization: `Bearer ${SUPABASE_KEY}`,
    'Content-Type': 'application/json'
  };

  const today = getKyivDate();

  const [rentals, clients, scooters] = await Promise.all([
    fetchJson(`${SUPABASE_URL}/rest/v1/rentals?select=*`, headers),
    fetchJson(`${SUPABASE_URL}/rest/v1/clients?select=*`, headers),
    fetchJson(`${SUPABASE_URL}/rest/v1/scooters?select=*`, headers)
  ]);

  const dueToday = rentals.filter((r) => {
    const active = !r.status || r.status === 'active';
    return active && r.next_payment_date === today;
  });

  console.log(`Date (Kyiv): ${today}. Due today: ${dueToday.length}`);

  if (dueToday.length === 0) {
    console.log('No payments due today.');
    return;
  }

  const lines = dueToday.map((r) => {
    const client = clients.find((c) => c.id === r.client_id);
    const scooter = scooters.find((s) => s.id === r.scooter_id);

    const clientName = client?.name || 'Клієнт';
    const scooterInfo = scooter
      ? `${scooter.code || ''} ${scooter.model || ''}`.trim()
      : 'Скутер';
    const amount = Number(r.amount || 0);

    return `• ${clientName} — ${scooterInfo} — ${amount} грн`;
  });

  const message = `Оплати на сьогодні (${today}):\n` + lines.join('\n');
  await sendMessage(CHAT_ID, message);

  console.log('Notification sent successfully.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
