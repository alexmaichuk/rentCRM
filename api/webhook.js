const SUPABASE_URL = 'https://edzryurrokvreosddqbz.supabase.co';

// За потреби підстав сюди реальні ID рахунків з таблиці accounts, якщо в transactions є account_id
const ACCOUNT_IDS = {
  cash: process.env.CASH_ACCOUNT_ID || null,
  card: process.env.CARD_ACCOUNT_ID || null
};

async function sbFetch(path, options = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: process.env.SUPABASE_SERVICE_KEY,
      Authorization: `Bearer ${process.env.SUPABASE_SERVICE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
      ...(options.headers || {})
    }
  });
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

async function tgFetch(method, body) {
  const res = await fetch(`https://api.telegram.org/bot${process.env.TG_BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  return res.json();
}

function getKyivDate() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Kyiv' });
}

// Безпечне додавання днів до дати формату YYYY-MM-DD без зсувів часових поясів
function addDays(dateStr, days) {
  const base = dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr : getKyivDate();
  const [y, m, d] = base.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + Number(days)));
  return dt.toISOString().slice(0, 10);
}

function getMainKeyboard(rentalId) {
  return {
    inline_keyboard: [
      [
        { text: '✅ Підтвердити оплату', callback_data: `pay_menu_${rentalId}` },
        { text: '⏳ Відтермінування', callback_data: `delay_menu_${rentalId}` }
      ],
      [
        { text: '❌ Відхилити', callback_data: `reject_${rentalId}` }
      ]
    ]
  };
}

function getPaymentMethodKeyboard(rentalId) {
  return {
    inline_keyboard: [
      [
        { text: '💵 Готівка', callback_data: `confirm_cash_${rentalId}` },
        { text: '💳 Картка', callback_data: `confirm_card_${rentalId}` }
      ],
      [
        { text: '⬅️ Назад', callback_data: `back_menu_${rentalId}` }
      ]
    ]
  };
}

function getDelayKeyboard(rentalId) {
  return {
    inline_keyboard: [
      [
        { text: '1 день', callback_data: `delay_1_${rentalId}` },
        { text: '2 дні', callback_data: `delay_2_${rentalId}` },
        { text: '3 дні', callback_data: `delay_3_${rentalId}` },
        { text: '4 дні', callback_data: `delay_4_${rentalId}` }
      ],
      [
        { text: '⬅️ Назад', callback_data: `back_menu_${rentalId}` }
      ]
    ]
  };
}

async function updateAdminMessage(msg, extraText, removeButtons = true) {
  const replyMarkup = removeButtons ? { inline_keyboard: [] } : undefined;
  if (msg.photo || msg.document) {
    const baseCaption = msg.caption || '';
    const payload = {
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      caption: `${baseCaption}\n\n${extraText}`.trim(),
      parse_mode: 'HTML'
    };
    if (removeButtons) payload.reply_markup = replyMarkup;
    await tgFetch('editMessageCaption', payload);
  } else {
    const baseText = msg.text || '';
    const payload = {
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: `${baseText}\n\n${extraText}`.trim(),
      parse_mode: 'HTML'
    };
    if (removeButtons) payload.reply_markup = replyMarkup;
    await tgFetch('editMessageText', payload);
  }
}

async function setAdminKeyboard(msg, keyboard) {
  await tgFetch('editMessageReplyMarkup', {
    chat_id: msg.chat.id,
    message_id: msg.message_id,
    reply_markup: keyboard
  });
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(200).send('RentCRM Bot is running');

  try {
    const update = req.body;

    if (update.callback_query) {
      const cb = update.callback_query;
      const data = cb.data || '';
      const msg = cb.message;

      // Підменю вибору каси
      if (data.startsWith('pay_menu_')) {
        const rentalId = data.replace('pay_menu_', '');
        await setAdminKeyboard(msg, getPaymentMethodKeyboard(rentalId));
        await tgFetch('answerCallbackQuery', { callback_query_id: cb.id, text: 'Оберіть касу' });
        return res.status(200).json({ ok: true });
      }

      // Підменю відтермінування (1-4 дні)
      if (data.startsWith('delay_menu_')) {
        const rentalId = data.replace('delay_menu_', '');
        await setAdminKeyboard(msg, getDelayKeyboard(rentalId));
        await tgFetch('answerCallbackQuery', { callback_query_id: cb.id, text: 'Оберіть кількість днів' });
        return res.status(200).json({ ok: true });
      }

      // Повернення до головного меню кнопок
      if (data.startsWith('back_menu_')) {
        const rentalId = data.replace('back_menu_', '');
        await setAdminKeyboard(msg, getMainKeyboard(rentalId));
        await tgFetch('answerCallbackQuery', { callback_query_id: cb.id });
        return res.status(200).json({ ok: true });
      }

      // Підтвердження оплати з вибором Готівка / Картка
      if (data.startsWith('confirm_cash_') || data.startsWith('confirm_card_')) {
        const isCash = data.startsWith('confirm_cash_');
        const rentalId = data.replace(isCash ? 'confirm_cash_' : 'confirm_card_', '');
        const methodLabel = isCash ? '💵 Готівка' : '💳 Картка';
        const methodText = isCash ? 'Готівка' : 'Картка';

        const rentals = await sbFetch(
          `rentals?id=eq.${rentalId}&select=*,clients(name,tg_chat_id),scooters(code,park_id)`
        );
        const rental = rentals?.[0];

        if (!rental) {
          await tgFetch('answerCallbackQuery', { callback_query_id: cb.id, text: 'Оренду не знайдено' });
          return res.status(200).json({ ok: true });
        }

        const newDate = addDays(rental.next_payment_date, 7);
        const amount = Number(rental.amount) || 0;

        await sbFetch(`rentals?id=eq.${rentalId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            next_payment_date: newDate,
            reminder_sent_date: null,
            screenshot_received_date: null,
            admin_msg_id: null
          })
        });

        const txPayload = {
          date: getKyivDate(),
          type: 'income',
          category: 'Оренда',
          amount,
          client_id: rental.client_id,
          scooter_id: rental.scooter_id,
          rental_id: rental.id,
          comment: `Оплата оренди (${rental.scooters?.code || 'скутер'}) — ${methodText}`
        };

        const accountId = isCash ? ACCOUNT_IDS.cash : ACCOUNT_IDS.card;
        if (accountId) txPayload.account_id = accountId;

        await sbFetch('transactions', {
          method: 'POST',
          body: JSON.stringify(txPayload)
        });

        await updateAdminMessage(
          msg,
          `✅ <b>ПІДТВЕРДЖЕНО (${methodLabel})!</b>\n📅 Наступна оплата: <b>${newDate}</b>\n💰 Записано у фінанси: <b>+${amount} ₴</b>`,
          true
        );

        if (rental.clients?.tg_chat_id) {
          await tgFetch('sendMessage', {
            chat_id: rental.clients.tg_chat_id,
            text: `✅ Дякуємо! Вашу оплату за скутер <b>${rental.scooters?.code || ''}</b> підтверджено (${methodText}).\nНаступна дата оплати: <b>${newDate}</b>.`,
            parse_mode: 'HTML'
          });
        }

        await tgFetch('answerCallbackQuery', {
          callback_query_id: cb.id,
          text: `Оплату підтверджено (${methodText})`
        });
        return res.status(200).json({ ok: true });
      }

      // Відтермінування на 1, 2, 3 або 4 дні
      if (/^delay_[1-4]_/.test(data)) {
        const [, daysStr, rentalId] = data.match(/^delay_([1-4])_(.+)$/);
        const days = Number(daysStr);
        const dayWord = days === 1 ? 'день' : 'дні';

        const rentals = await sbFetch(
          `rentals?id=eq.${rentalId}&select=*,clients(name,tg_chat_id),scooters(code)`
        );
        const rental = rentals?.[0];

        if (!rental) {
          await tgFetch('answerCallbackQuery', { callback_query_id: cb.id, text: 'Оренду не знайдено' });
          return res.status(200).json({ ok: true });
        }

        const newDate = addDays(rental.next_payment_date, days);

        await sbFetch(`rentals?id=eq.${rentalId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            next_payment_date: newDate,
            reminder_sent_date: null,
            screenshot_received_date: null,
            admin_msg_id: null
          })
        });

        await updateAdminMessage(
          msg,
          `⏳ <b>ВІДТЕРМІНОВАНО НА +${days} ${dayWord.toUpperCase()}!</b>\n📅 Нова дата оплати: <b>${newDate}</b>`,
          true
        );

        if (rental.clients?.tg_chat_id) {
          await tgFetch('sendMessage', {
            chat_id: rental.clients.tg_chat_id,
            text: `⏳ Оплату за скутер <b>${rental.scooters?.code || ''}</b> перенесено на <b>${newDate}</b> (+${days} ${dayWord}).`,
            parse_mode: 'HTML'
          });
        }

        await tgFetch('answerCallbackQuery', {
          callback_query_id: cb.id,
          text: `Перенесено на +${days} ${dayWord}`
        });
        return res.status(200).json({ ok: true });
      }

      // Відхилення скріншоту / заявки
      if (data.startsWith('reject_')) {
        const rentalId = data.replace('reject_', '');
        const rentals = await sbFetch(
          `rentals?id=eq.${rentalId}&select=*,clients(name,tg_chat_id),scooters(code)`
        );
        const rental = rentals?.[0];

        if (!rental) {
          await tgFetch('answerCallbackQuery', { callback_query_id: cb.id, text: 'Оренду не знайдено' });
          return res.status(200).json({ ok: true });
        }

        await sbFetch(`rentals?id=eq.${rentalId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            screenshot_received_date: null,
            admin_msg_id: null
          })
        });

        await updateAdminMessage(
          msg,
          `❌ <b>ВІДХИЛЕНО!</b> Клієнту надіслано запит на повторну відправку.`,
          true
        );

        if (rental.clients?.tg_chat_id) {
          await tgFetch('sendMessage', {
            chat_id: rental.clients.tg_chat_id,
            text: `❌ Надісланий скріншот по оренді скутера <b>${rental.scooters?.code || ''}</b> було відхилено. Будь ласка, перевірте оплату/суму та надішліть коректний скріншот квитанції.`,
            parse_mode: 'HTML'
          });
        }

        await tgFetch('answerCallbackQuery', {
          callback_query_id: cb.id,
          text: 'Відхилено, клієнта повідомлено'
        });
        return res.status(200).json({ ok: true });
      }

      await tgFetch('answerCallbackQuery', { callback_query_id: cb.id });
      return res.status(200).json({ ok: true });
    }

    const msg = update.message;
    if (!msg) return res.status(200).json({ ok: true });

    const chatId = msg.chat.id;
    const text = msg.text || '';

    if (text.startsWith('/start')) {
      const clientId = text.split(' ')[1];
      if (clientId) {
        await sbFetch(`clients?id=eq.${clientId}`, {
          method: 'PATCH',
          body: JSON.stringify({ tg_chat_id: chatId })
        });
        await tgFetch('sendMessage', {
          chat_id: chatId,
          text: '👋 Вітаємо! Ваш акаунт успішно підключено до сповіщень про оренду.\n\nКоли прийде час оплати, просто надішліть сюди скріншот квитанції.'
        });
      } else {
        await tgFetch('sendMessage', {
          chat_id: chatId,
          text: '👋 Привіт! Щоб підключити сповіщення, перейдіть за персональним посиланням від менеджера парку.'
        });
      }
      return res.status(200).json({ ok: true });
    }

    if (msg.photo || msg.document) {
      const clients = await sbFetch(`clients?tg_chat_id=eq.${chatId}`);
      const client = clients?.[0];

      if (!client) {
        await tgFetch('sendMessage', {
          chat_id: chatId,
          text: '⚠️ Ваш Telegram ще не прив’язаний до профілю. Попросіть у менеджера посилання для підключення.'
        });
        return res.status(200).json({ ok: true });
      }

      const rentals = await sbFetch(
        `rentals?client_id=eq.${client.id}&status=eq.active&select=*,scooters(code,model)`
      );
      const rental = rentals?.[0];

      if (!rental) {
        await tgFetch('sendMessage', {
          chat_id: chatId,
          text: 'У вас зараз немає активної оренди в системі.'
        });
        return res.status(200).json({ ok: true });
      }

      if (!rental.reminder_sent_date) {
        await tgFetch('sendMessage', {
          chat_id: chatId,
          text: `✅ Ваша оренда вже оплачена! Наступна дата оплати: <b>${rental.next_payment_date}</b>.\n\nНадсилати скріншот потрібно лише після отримання нагадування про наступну оплату.`,
          parse_mode: 'HTML'
        });
        return res.status(200).json({ ok: true });
      }

      if (rental.admin_msg_id && process.env.TG_CHAT_ID) {
        await tgFetch('deleteMessage', {
          chat_id: process.env.TG_CHAT_ID,
          message_id: rental.admin_msg_id
        });
      }

      await sbFetch(`rentals?id=eq.${rental.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          screenshot_received_date: getKyivDate(),
          admin_msg_id: null
        })
      });

      const caption =
        `💸 <b>Скріншот оплати!</b>\n` +
        `👤 Клієнт: ${client.name} (${client.phone})\n` +
        `🛴 Скутер: ${rental.scooters?.code || '—'} (${rental.scooters?.model || ''})\n` +
        `💰 Сума: <b>${rental.amount} ₴</b>\n` +
        `📅 Дата оплати: ${rental.next_payment_date}`;

      const replyMarkup = getMainKeyboard(rental.id);

      if (msg.photo) {
        const fileId = msg.photo[msg.photo.length - 1].file_id;
        await tgFetch('sendPhoto', {
          chat_id: process.env.TG_CHAT_ID,
          photo: fileId,
          caption,
          parse_mode: 'HTML',
          reply_markup: replyMarkup
        });
      } else if (msg.document) {
        await tgFetch('sendDocument', {
          chat_id: process.env.TG_CHAT_ID,
          document: msg.document.file_id,
          caption,
          parse_mode: 'HTML',
          reply_markup: replyMarkup
        });
      }

      await tgFetch('sendMessage', {
        chat_id: chatId,
        text: '⏳ Скріншот отримано і передано менеджеру на перевірку. Очікуйте підтвердження!'
      });
    }

    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error(err);
    return res.status(200).json({ ok: false });
  }
};
