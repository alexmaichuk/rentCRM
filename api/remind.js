// 2. Надсилаємо картку адміну і запам'ятовуємо її message_id
    let adminMsgId = null;
    if (process.env.TG_CHAT_ID) {
      const adminRes = await fetch(`https://api.telegram.org/bot${process.env.TG_BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: process.env.TG_CHAT_ID,
          text: `📢 <b>Нагадування надіслано</b>\n\n👤 Клієнт: ${client.name}\n🛴 Скутер: ${scooterCode}\n💰 Сума: <b>${rental.amount} ₴</b> (до ${rental.next_payment_date})\n\nСтатус: 🔴 <b>Не оплачено</b>`,
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: [
              [
                { text: '✅ Підтвердити оплату', callback_data: `pay_menu_${rental.id}` },
                { text: '⏳ Відтермінування', callback_data: `delay_menu_${rental.id}` }
              ],
              [
                { text: '❌ Відхилити', callback_data: `reject_${rental.id}` }
              ]
            ]
          }
        })
      });
      const adminData = await adminRes.json();
      adminMsgId = adminData?.result?.message_id || null;
    }
