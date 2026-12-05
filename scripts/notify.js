const SUPABASE_URL = process.env.SUPABASE_URL || 'https://edzryurrokvreosddqbz.supabase.co';
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;
const TG_BOT_TOKEN = process.env.TG_BOT_TOKEN;
const TG_CHAT_ID = process.env.TG_CHAT_ID;

function getKyivDate() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Kyiv' });
}

async function sendTelegramMessage(payload) {
  const res = await fetch(`https://api.telegram.org/bot${TG_BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (!data.ok) {
    throw new Error(`Telegram API error: ${JSON.stringify(data)}`);
  }
  return data;
}

async function main() {
  if (!SUPABASE_SERVICE_KEY || !TG_BOT_TOKEN) {
    throw new Error('Missing required env vars: SUPABASE_SERVICE_KEY or TG_BOT_TOKEN');
  }

  const sbHeaders = {
    apikey: SUPABASE_SERVICE_KEY,
    Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
    'Content-Type': 'application/json'
  };

  const today = getKyivDate();

  const query = new URLSearchParams({
    select: '*,clients(name,phone,tg_chat_id),scooters(code,model)',
    next_payment_date: `eq.${today}`
  });

  const rRes = await fetch(`${SUPABASE_URL}/rest/v1/rentals?${query.toString()}`, {
    headers: sbHeaders
  });

  if (!rRes.ok) {
    const errText = await rRes.text();
    throw new Error(`Supabase fetch error (${rRes.status}): ${errText}`);
  }

  const rentals = await rRes.json();
  const candidates = rentals.filter((r) => {
    const isActive = !r.status || r.status === 'active';
    const alreadySentToday = r.reminder_sent_date === today;
    return isActive && !alreadySentToday;
  });

  console.log(`Kyiv date: ${today}. Rentals due today: ${rentals.length}, to notify: ${candidates.length}`);

  for (const rental of candidates) {
    const client = rental.clients;
    const scooterCode = rental.scooters?.code || '—';

    if (!client?.tg_chat_id) {
      console.log(`Rental ${rental.id}: client has no tg_chat_id, skipping client message.`);
      continue;
    }

    // 1. Надсилаємо нагадування клієнту
    await sendTelegramMessage({
      chat_id: client.tg_chat_id,
      text: `👋 Привіт, ${client.name}!\n\nНагадуємо про оплату оренди скутера <b>${scooterCode}</b> (до ${rental.next_payment_date}).\n💰 Сума до сплати: <b>${rental.amount} ₴</b>\n\nПісля оплати просто надішліть сюди скріншот квитанції.`,
      parse_mode: 'HTML'
    });

    // 2. Надсилаємо картку адміну з кнопкою підтвердження оплати
    let adminMsgId = null;
    if (TG_CHAT_ID) {
      const adminData = await sendTelegramMessage({
        chat_id: TG_CHAT_ID,
        text: `📢 <b>Автонагадування надіслано</b>\n\n👤 Клієнт: ${client.name}\n🛴 Скутер: ${scooterCode}\n💰 Сума: <b>${rental.amount} ₴</b> (до ${rental.next_payment_date})\n\nСтатус: 🔴 <b>Не оплачено</b>`,
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[
            { text: '✅ Підтвердити оплату (+7 дн)', callback_data: `confirm_${rental.id}` }
          ]]
        }
      });
      adminMsgId = adminData?.result?.message_id || null;
    }

    // 3. Оновлюємо дату відправки та ID повідомлення адміна
    const patchRes = await fetch(`${SUPABASE_URL}/rest/v1/rentals?id=eq.${rental.id}`, {
      method: 'PATCH',
      headers: sbHeaders,
      body: JSON.stringify({
        reminder_sent_date: today,
        admin_msg_id: adminMsgId
      })
    });

    if (!patchRes.ok) {
      const patchErr = await patchRes.text();
      console.error(`Failed to patch rental ${rental.id}: ${patchRes.status} ${patchErr}`);
    } else {
      console.log(`Notified client ${client.name} for rental ${rental.id}.`);
    }
  }

  console.log('Done.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
