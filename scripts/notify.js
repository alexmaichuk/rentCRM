const SUPABASE_URL = process.env.SUPABASE_URL || 'https://edzryurrokvreosddqbz.supabase.co';
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_KEY;
const BOT_TOKEN = process.env.TG_BOT_TOKEN;
const ADMIN_CHAT_ID = process.env.TG_CHAT_ID || process.env.ADMIN_CHAT_ID;

function getKyivDateStr() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Kyiv',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
}

async function sendTelegram(chatId, text) {
  if (!chatId) return;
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
    throw new Error(`Telegram send error (${chatId}): ${JSON.stringify(data)}`);
  }
}

async function main() {
  if (!SUPABASE_URL || !SUPABASE_KEY || !BOT_TOKEN) {
    throw new Error('Missing required secrets: SUPABASE_URL, SUPABASE_SERVICE_KEY, or TG_BOT_TOKEN');
  }

  const headers = {
    apikey: SUPABASE_KEY,
    Authorization: `Bearer ${SUPABASE_KEY}`,
    'Content-Type': 'application/json'
  };

  const todayStr = getKyivDateStr();

  const [rentalsRes, clientsRes, scootersRes] = await Promise.all([
    fetch(`${SUPABASE_URL}/rest/v1/rentals?select=*`, { headers }),
    fetch(`${SUPABASE_URL}/rest/v1/clients?select=*`, { headers }),
    fetch(`${SUPABASE_URL}/rest/v1/scooters?select=*`, { headers })
  ]);

  if (!rentalsRes.ok) {
    throw new Error(`Failed to fetch rentals: ${rentalsRes.status} ${await rentalsRes.text()}`);
  }
  if (!clientsRes.ok) {
    throw new Error(`Failed to fetch clients: ${clientsRes.status} ${await clientsRes.text()}`);
  }
  if (!scootersRes.ok) {
    throw new Error(`Failed to fetch scooters: ${scootersRes.status} ${await scootersRes.text()}`);
  }

  const rentals = await rentalsRes.json();
  const clients = await clientsRes.json();
  const scooters = await scootersRes.json();

  // Беремо активні оренди з оплатою саме СЬОГОДНІ
  const todayRentals = rentals.filter((r) => {
    const isActive = !r.status || r.status === 'active';
    return isActive && r.next_payment_date === todayStr;
  });

  console.log(`Kyiv today: ${todayStr}. Payments due today: ${todayRentals.length}`);

  if (todayRentals.length === 0) {
    console.log('No payments due today. Nothing to send.');
    return;
  }

  const summaryLines = [];

  for (const r of todayRentals) {
    const client = clients.find((c) => c.id === r.client_id);
    const scooter = scooters.find((s) => s.id === r.scooter_id);

    const clientName = client?.name || 'Клієнт';
    const scooterLabel = scooter ? `${scooter.code || ''} ${scooter.model || ''}`.trim() : 'Скутер';
    const amount = Number(r.amount || 0);

    const clientText =
      `Нагадування про оплату оренди на сьогодні (${todayStr}):\n` +
      `Транспорт: ${scooterLabel}\n` +
      `Сума до сплати: ${amount} грн`;

    if (client?.tg_chat_id) {
      await sendTelegram(client.tg_chat_id, clientText);
    }

    summaryLines.push(`• ${clientName} — ${scooterLabel} — ${amount} грн`);
  }

  if (ADMIN_CHAT_ID) {
    await sendTelegram(
      ADMIN_CHAT_ID,
      `Оплати на сьогодні (${todayStr}):\n` + summaryLines.join('\n')
    );
  }

  console.log('Reminders sent successfully.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
