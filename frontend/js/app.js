/* ==========================================================================
   Umai CRM — ASR Engine MVP · логика стенда (Vanilla JS, без сборки)

   Содержание:
     1. Данные: 3 захардкоженных ответа API (Offline Preset Mode), поля CRM, метрики ТЗ
     2. Утилиты
     3. UI-компоненты: dropdown (div + ul), теги словаря, toast
     4. Состояние, загрузка файла, режимы
     5. Запуск: offline-пресет / live POST /v1/transcribe
     6. Рендер: транскрипт, CRM + Quote Grounding, метрики, JSON
   ========================================================================== */
(() => {
  'use strict';

  /* ======================================================================
     1. ДАННЫЕ
     ====================================================================== */

  /* Три полных ответа API в формате JobResponse (имитация POST /v1/transcribe).
     Идентичны backend/presets.py — Live и Offline режимы выглядят одинаково. */
  const PRESET_RESPONSES = [
    {
      no_speech: false,
      message: null,
      segments: [
        {
          id: 1,
          speaker: "Клиент",
          start: 0.0,
          end: 6.4,
          lang: "kk",
          text_raw: "Сәлеметсіз бе, менің қызым тоғыз жаста, соған математикаға жаздырғым келеді.",
          text: "Сәлеметсіз бе, менің қызым 9 жаста, соған математикаға жаздырғым келеді."
        },
        {
          id: 2,
          speaker: "Клиент",
          start: 6.9,
          end: 14.2,
          lang: "ru",
          text_raw: "Подскажите, пожалуйста, есть ли свободные места в группе и как с вами связаться?",
          text: "Подскажите, пожалуйста, есть ли свободные места в группе и как с вами связаться?"
        }
      ],
      entities: {
        child_name: { value: null, evidence: null, start: null },
        age_grade: { value: "9 лет", evidence: "қызым тоғыз жаста", start: 1.9 },
        direction: { value: "Математика", evidence: "математикаға жаздырғым келеді", start: 3.9 },
        branch: { value: null, evidence: null, start: null },
        preferred_time: { value: null, evidence: null, start: null },
        objection: { value: null, evidence: null, start: null },
        agreement: { value: null, evidence: null, start: null }
      },
      meta: {
        model: "whisper-large-v3",
        compute_type: "int8_float16",
        device: "cuda:0",
        sample_rate: 16000,
        audio_duration_sec: 14.2,
        processing_time_sec: 1.3,
        rtf: 0.09,
        vad_speech_ratio: 0.91,
        source: "whatsapp_voice",
        pipeline: [
          { name: "VAD (Silero)", duration_ms: 120, skipped: false },
          { name: "ASR (Whisper large-v3)", duration_ms: 840, skipped: false },
          { name: "Диаризация", duration_ms: 150, skipped: false },
          { name: "Нормализация (ITN)", duration_ms: 60, skipped: false },
          { name: "Извлечение CRM", duration_ms: 130, skipped: false }
        ]
      }
    },
    {
      no_speech: false,
      message: null,
      segments: [
        {
          id: 1,
          speaker: "Администратор",
          start: 0.0,
          end: 5.2,
          lang: "ru",
          text_raw: "Добрый день, учебный центр «Дарын», администратор Айгерим, слушаю вас.",
          text: "Добрый день, учебный центр «Дарын», администратор Айгерим, слушаю вас."
        },
        {
          id: 2,
          speaker: "Клиент",
          start: 5.4,
          end: 12.8,
          lang: "kk",
          text_raw: "Сәлеметсіз бе, ұлым он бірінші сыныпта оқиды, математикадан ЕНТ-ға дайындайтын топқа жазғым келіп еді.",
          text: "Сәлеметсіз бе, ұлым 11-сыныпта оқиды, математикадан ЕНТ-ға дайындайтын топқа жазғым келіп еді."
        },
        {
          id: 3,
          speaker: "Администратор",
          start: 13.0,
          end: 16.4,
          lang: "ru",
          text_raw: "Конечно, запишем. Как зовут вашего сына?",
          text: "Конечно, запишем. Как зовут вашего сына?"
        },
        {
          id: 4,
          speaker: "Клиент",
          start: 16.8,
          end: 20.1,
          lang: "kk",
          text_raw: "Есімі Алмас.",
          text: "Есімі Алмас."
        },
        {
          id: 5,
          speaker: "Администратор",
          start: 20.6,
          end: 29.9,
          lang: "ru",
          text_raw: "Алмас, приятно познакомиться. У нас два филиала: на проспекте Туран и на Кабанбай батыра. Какой вам удобнее?",
          text: "Алмас, приятно познакомиться. У нас 2 филиала: на проспекте Туран и на Кабанбай батыра. Какой вам удобнее?"
        },
        {
          id: 6,
          speaker: "Клиент",
          start: 30.4,
          end: 35.8,
          lang: "ru",
          text_raw: "Мне ближе на Кабанбай батыра. Там есть вечерние группы?",
          text: "Мне ближе на Кабанбай батыра. Там есть вечерние группы?"
        },
        {
          id: 7,
          speaker: "Администратор",
          start: 36.2,
          end: 44.9,
          lang: "ru",
          text_raw: "Да, группа по вторникам и четвергам, занятия начинаются в шесть тридцать вечера.",
          text: "Да, группа по вторникам и четвергам, занятия начинаются в 18:30."
        },
        {
          id: 8,
          speaker: "Клиент",
          start: 45.3,
          end: 50.6,
          lang: "ru",
          text_raw: "В шесть тридцать мы не успеем. Мне удобнее после семи вечера, по вторникам и четвергам.",
          text: "В 18:30 мы не успеем. Мне удобнее после 19:00, по вторникам и четвергам."
        },
        {
          id: 9,
          speaker: "Администратор",
          start: 51.0,
          end: 57.6,
          lang: "kk",
          text_raw: "Түсіндім. Абонемент айына жиырма бес мың теңге тұрады.",
          text: "Түсіндім. Абонемент айына 25 000 теңге тұрады."
        },
        {
          id: 10,
          speaker: "Клиент",
          start: 58.0,
          end: 64.5,
          lang: "ru",
          text_raw: "Дороговато для нас. Нужно сначала посоветоваться с мужем.",
          text: "Дороговато для нас. Нужно сначала посоветоваться с мужем."
        },
        {
          id: 11,
          speaker: "Администратор",
          start: 65.0,
          end: 73.8,
          lang: "ru",
          text_raw: "Понимаю. Давайте запишу Алмаса на бесплатное пробное занятие, а вы пока всё обсудите.",
          text: "Понимаю. Давайте запишу Алмаса на бесплатное пробное занятие, а вы пока всё обсудите."
        },
        {
          id: 12,
          speaker: "Клиент",
          start: 74.2,
          end: 81.0,
          lang: "ru",
          text_raw: "Да, запишите на пробное во вторник, а я перезвоню вам в четверг.",
          text: "Да, запишите на пробное во вторник, а я перезвоню вам в четверг."
        },
        {
          id: 13,
          speaker: "Администратор",
          start: 81.5,
          end: 85.0,
          lang: "ru",
          text_raw: "Отлично, ждём вас. Всего доброго!",
          text: "Отлично, ждём вас. Всего доброго!"
        }
      ],
      entities: {
        child_name: { value: "Алмас", evidence: "Есімі Алмас", start: 16.8 },
        age_grade: { value: "11 класс", evidence: "ұлым он бірінші сыныпта оқиды", start: 5.4 },
        direction: { value: "ЕНТ — математика", evidence: "математикадан ЕНТ-ға дайындайтын топқа жазғым келіп еді", start: 5.4 },
        branch: { value: "Кабанбай батыра", evidence: "Мне ближе на Кабанбай батыра", start: 30.4 },
        preferred_time: { value: "Вт, Чт — после 19:00", evidence: "после семи вечера, по вторникам и четвергам", start: 45.3 },
        objection: { value: "Цена (дороговато), нужно обсудить с мужем", evidence: "Дороговато для нас. Нужно сначала посоветоваться с мужем", start: 58.0 },
        agreement: { value: "Пробное занятие во вторник; клиент перезвонит в четверг", evidence: "запишите на пробное во вторник, а я перезвоню вам в четверг", start: 74.2 }
      },
      meta: {
        model: "whisper-large-v3",
        compute_type: "int8_float16",
        device: "cuda:0",
        sample_rate: 8000,
        audio_duration_sec: 85.6,
        processing_time_sec: 4.9,
        rtf: 0.06,
        vad_speech_ratio: 0.87,
        source: "telephony_8khz",
        pipeline: [
          { name: "VAD (Silero)", duration_ms: 310, skipped: false },
          { name: "ASR (Whisper large-v3)", duration_ms: 3120, skipped: false },
          { name: "Диаризация", duration_ms: 780, skipped: false },
          { name: "Нормализация (ITN)", duration_ms: 190, skipped: false },
          { name: "Извлечение CRM", duration_ms: 500, skipped: false }
        ]
      }
    },
    {
      no_speech: true,
      message: "Речь не обнаружена. Whisper large-v3 отфильтрован каскадом VAD.",
      segments: [],
      entities: null,
      meta: {
        model: "whisper-large-v3",
        compute_type: "int8_float16",
        device: "cuda:0",
        sample_rate: 8000,
        audio_duration_sec: 12.4,
        processing_time_sec: 0.2,
        rtf: 0.02,
        vad_speech_ratio: 0.0,
        source: "pbx_busy_tone",
        pipeline: [
          { name: "VAD (Silero)", duration_ms: 180, skipped: false },
          { name: "ASR (Whisper large-v3)", duration_ms: 0, skipped: true },
          { name: "Диаризация", duration_ms: 0, skipped: true },
          { name: "Нормализация (ITN)", duration_ms: 0, skipped: true },
          { name: "Извлечение CRM", duration_ms: 0, skipped: true }
        ]
      }
    }
  ];

  const PRESETS = [
    {
      id: 'whatsapp',
      title: 'Голосовое сообщение WhatsApp',
      subtitle: 'Смешанная речь · KK + RU · 14 с',
      icon: 'mic',
      file: { name: 'whatsapp_voice_30-11-2026.ogg', size: 48210, type: 'ogg' },
      response: PRESET_RESPONSES[0],
    },
    {
      id: 'call8k',
      title: 'Разговор 8 кГц (Администратор и Клиент)',
      subtitle: 'Диаризация · нормализация · 7 полей CRM',
      icon: 'phone',
      file: { name: 'call_incoming_8khz.wav', size: 1369600, type: 'wav' },
      response: PRESET_RESPONSES[1],
    },
    {
      id: 'silence',
      title: 'Тишина / Гудки АТС',
      subtitle: 'Защита от галлюцинаций · no_speech',
      icon: 'mute',
      file: { name: 'pbx_busy_tone.wav', size: 198400, type: 'wav' },
      response: PRESET_RESPONSES[2],
    },
  ];

  const DIRECTIONS = [
    { value: 'incoming', label: 'Входящий', description: 'Клиент звонит в центр', icon: 'phone-in' },
    { value: 'outgoing', label: 'Исходящий', description: 'Администратор звонит клиенту', icon: 'phone-out' },
  ];

  const CRM_FIELDS = [
    { key: 'child_name', label: 'Имя ребёнка', icon: 'user' },
    { key: 'age_grade', label: 'Возраст / Класс', icon: 'cake' },
    { key: 'direction', label: 'Направление', icon: 'cap' },
    { key: 'branch', label: 'Филиал', icon: 'pin' },
    { key: 'preferred_time', label: 'Удобное время', icon: 'clock' },
    { key: 'objection', label: 'Возражение', icon: 'warn' },
    { key: 'agreement', label: 'Договорённость', icon: 'doc-check' },
  ];

  /* Целевые показатели из ТЗ (п. 8.1) */
  const TARGET_METRICS = [
    { short: 'WER', threshold: '< 18%', title: 'Голосовые', desc: 'Голосовые сообщения мессенджеров, смешанная речь KK + RU, 16 кГц' },
    { short: 'WER', threshold: '< 28%', title: 'Звонки 8 кГц', desc: 'Телефонный канал: полоса 300–3400 Гц, кодек μ-law, шумы и перебивания' },
    { short: 'DER', threshold: '< 15%', title: 'Диаризация', desc: 'Ошибка разделения реплик между ролями «Администратор» и «Клиент»' },
    { short: 'Галлюцинации', threshold: '< 1%', title: 'Шум / Гудки', desc: 'Ложный текст на тишине, гудках АТС и фоновом шуме (каскад VAD)' },
  ];

  /* Опорные значения демо-прогона backend/benchmark/run_eval.py */
  const DEMO_RUN = [
    { label: 'WER', value: '17.4%', hint: 'Words Error Rate' },
    { label: 'CER', value: '6.2%', hint: 'Character Error Rate' },
    { label: 'Hallucination', value: '0.8%', hint: 'на тишине' },
    { label: 'p95 Latency', value: '2.1 s', hint: 'end-to-end' },
  ];

  const SUGGESTED_TAGS = ['ЕНТ', 'НИШ', 'Азамат', 'Астана', 'Пробный урок'];
  const MAX_TAGS = 50;
  const MAX_FILE_BYTES = 25 * 1024 * 1024;
  const ALLOWED_EXT = ['ogg', 'mp3', 'wav'];
  const OFFLINE_DELAY_MS = 1500;
  const LIVE_TIMEOUT_MS = 120000;
  const DEFAULT_API_DOCS = 'https://github.com/Amir3003/umai-asr-mvp/tree/main/backend#api';

  const PIPELINE_LOG = [
    'Загрузка аудио в буфер GPU',
    'VAD (Silero): выделение речевых фрагментов',
    'ASR (Whisper large-v3, int8_float16): декодирование',
    'Диаризация: разделение на Администратора и Клиента',
    'Нормализация чисел (ITN) и извлечение полей CRM',
  ];

  /* ======================================================================
     2. УТИЛИТЫ
     ====================================================================== */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const icon = (name, cls = 'w-4 h-4') => `<svg class="${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;

  const escapeHtml = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const pad2 = (n) => String(n).padStart(2, '0');
  function fmtTime(sec) {
    const t = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(t / 3600);
    const m = Math.floor((t % 3600) / 60);
    const s = t % 60;
    return h ? `${pad2(h)}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`;
  }

  function fmtSize(bytes) {
    if (bytes < 1024) return `${bytes} Б`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
    return `${(bytes / 1024 / 1024).toFixed(2)} МБ`;
  }

  /* Русские числительные: 1 реплика, 2 реплики, 5 реплик */
  function plural(n, one, few, many) {
    const m10 = n % 10, m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return one;
    if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
    return many;
  }

  const randHex = (n) => Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const extOf = (name) => (name.split('.').pop() || '').toLowerCase();
  const isAdmin = (speaker) => /админ/i.test(speaker || '');

  function safeStorage(op, key, value) {
    try {
      if (op === 'get') return window.localStorage.getItem(key);
      window.localStorage.setItem(key, value);
    } catch (_) { /* приватный режим / запрет — не критично */ }
    return null;
  }

  /* ======================================================================
     3. UI-КОМПОНЕНТЫ
     ====================================================================== */

  /* ---- Toast ---------------------------------------------------------- */
  function toast(message, type = 'info', title) {
    const kinds = {
      error: { ic: 'warn', cls: 'text-red-600 bg-red-50' },
      success: { ic: 'check', cls: 'text-emerald-600 bg-emerald-50' },
      info: { ic: 'info', cls: 'text-blue-600 bg-blue-50' },
    };
    const k = kinds[type] || kinds.info;
    const node = document.createElement('div');
    node.className = 'toast';
    node.setAttribute('role', type === 'error' ? 'alert' : 'status');
    node.innerHTML = `
      <span class="grid place-items-center w-8 h-8 rounded-lg flex-none ${k.cls}">${icon(k.ic, 'w-[18px] h-[18px]')}</span>
      <div class="min-w-0 flex-1 pt-0.5">
        ${title ? `<p class="font-semibold text-slate-900">${escapeHtml(title)}</p>` : ''}
        <p class="leading-relaxed break-words">${escapeHtml(message)}</p>
      </div>
      <button type="button" class="grid place-items-center w-6 h-6 rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700 flex-none" aria-label="Закрыть">${icon('x', 'w-3.5 h-3.5')}</button>`;
    const close = () => {
      node.classList.add('out');
      setTimeout(() => node.remove(), 200);
    };
    $('button', node).addEventListener('click', close);
    $('#toasts').appendChild(node);
    setTimeout(close, type === 'error' ? 7000 : 4000);
  }

  /* ---- Кастомный dropdown: div + ul (никаких нативных <select>) ------------ */
  const openDropdowns = new Set();
  function closeAllDropdowns(except) {
    openDropdowns.forEach((dd) => dd !== except && dd.close());
  }
  document.addEventListener('pointerdown', (e) => {
    openDropdowns.forEach((dd) => { if (!dd.root.contains(e.target)) dd.close(); });
  });

  function createDropdown(root, { options, value, onChange }) {
    const uid = `dd-${Math.random().toString(36).slice(2, 8)}`;
    const labelledby = root.dataset.labelledby;
    root.innerHTML = `
      <button type="button" class="dd-trigger" role="combobox" aria-haspopup="listbox" aria-expanded="false"
              aria-controls="${uid}-list" ${labelledby ? `aria-labelledby="${labelledby}"` : ''}>
        <span class="dd-value flex items-center gap-2.5 min-w-0 flex-1"></span>
        ${icon('chevron', 'w-4 h-4 dd-chevron')}
      </button>
      <ul id="${uid}-list" class="dd-list" role="listbox" tabindex="-1"></ul>`;

    const trigger = $('.dd-trigger', root);
    const list = $('.dd-list', root);
    const valueEl = $('.dd-value', root);
    let current = value;
    let active = -1;

    let items = [];
    function buildList() {
      list.innerHTML = options
      .map(
        (o, i) => `
        <li id="${uid}-opt-${i}" class="dd-option" role="option" data-index="${i}" aria-selected="false">
          ${o.icon ? `<span class="grid place-items-center w-8 h-8 rounded-lg bg-slate-100 text-slate-600 flex-none">${icon(o.icon, 'w-4 h-4')}</span>` : ''}
          <span class="min-w-0">
            <span class="block font-semibold leading-snug">${escapeHtml(o.label)}</span>
            ${o.description ? `<span class="block text-xs text-slate-500 mt-0.5 leading-snug">${escapeHtml(o.description)}</span>` : ''}
          </span>
          ${icon('check', 'w-4 h-4 dd-check')}
        </li>`
      )
      .join('');
      items = $$('.dd-option', list);
    }
    buildList();

    function paint() {
      const idx = options.findIndex((o) => o.value === current);
      const o = options[idx] || options[0];
      valueEl.innerHTML = `
        ${o.icon ? `<span class="grid place-items-center w-7 h-7 rounded-lg bg-blue-50 text-blue-600 flex-none">${icon(o.icon, 'w-4 h-4')}</span>` : ''}
        <span class="min-w-0">
          <span class="block font-semibold truncate leading-tight">${escapeHtml(o.label)}</span>
          ${o.description ? `<span class="block text-xs text-slate-500 truncate leading-tight mt-0.5">${escapeHtml(o.description)}</span>` : ''}
        </span>`;
      items.forEach((li, i) => li.setAttribute('aria-selected', String(i === idx)));
    }

    function setActive(i) {
      active = (i + items.length) % items.length;
      items.forEach((li, k) => li.classList.toggle('is-active', k === active));
      trigger.setAttribute('aria-activedescendant', items[active].id);
      items[active].scrollIntoView({ block: 'nearest' });
    }

    function open() {
      closeAllDropdowns(api);
      root.classList.add('is-open');
      trigger.setAttribute('aria-expanded', 'true');
      openDropdowns.add(api);
      setActive(Math.max(0, options.findIndex((o) => o.value === current)));
    }

    function close() {
      root.classList.remove('is-open');
      trigger.setAttribute('aria-expanded', 'false');
      trigger.removeAttribute('aria-activedescendant');
      openDropdowns.delete(api);
    }

    function select(i) {
      current = options[i].value;
      paint();
      close();
      onChange && onChange(current);
    }

    trigger.addEventListener('click', () => (root.classList.contains('is-open') ? close() : open()));
    trigger.addEventListener('keydown', (e) => {
      const isOpen = root.classList.contains('is-open');
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!isOpen) open();
        else setActive(active + (e.key === 'ArrowDown' ? 1 : -1));
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (!isOpen) open();
        else select(active);
      } else if (e.key === 'Escape' && isOpen) {
        e.preventDefault();
        close();
      } else if (e.key === 'Tab' && isOpen) {
        close();
      } else if (e.key === 'Home' && isOpen) {
        e.preventDefault();
        setActive(0);
      } else if (e.key === 'End' && isOpen) {
        e.preventDefault();
        setActive(items.length - 1);
      }
    });
    list.addEventListener('mousemove', (e) => {
      const li = e.target.closest('.dd-option');
      if (li) setActive(Number(li.dataset.index));
    });
    list.addEventListener('click', (e) => {
      const li = e.target.closest('.dd-option');
      if (li) {
        select(Number(li.dataset.index));
        trigger.focus();
      }
    });

    const api = {
      root,
      close,
      get value() { return current; },
      set(v) { current = v; paint(); },
      setOptions(next) { options = next; buildList(); paint(); },
    };
    paint();
    return api;
  }

  /* ---- Теги словаря --------------------------------------------------------- */
  function createTagInput({ box, input, counter, suggest, initial, onChange }) {
    let tags = [];

    function render() {
      $$('.tag-pill', box).forEach((n) => n.remove());
      const frag = document.createDocumentFragment();
      tags.forEach((t, i) => {
        const pill = document.createElement('span');
        pill.className = 'tag-pill';
        pill.innerHTML = `<span>${escapeHtml(t)}</span><button type="button" aria-label="Удалить «${escapeHtml(t)}»" data-i="${i}">${icon('x', 'w-3 h-3')}</button>`;
        frag.appendChild(pill);
      });
      box.insertBefore(frag, input);
      counter.textContent = `${tags.length} / ${MAX_TAGS}`;
      input.placeholder = tags.length ? 'Добавить ещё…' : 'Введите слово и нажмите Enter';

      suggest.innerHTML = '';
      SUGGESTED_TAGS.filter((s) => !tags.some((t) => t.toLowerCase() === s.toLowerCase())).forEach((s) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'suggest-chip';
        b.innerHTML = `${icon('plus', 'w-3 h-3')}${escapeHtml(s)}`;
        b.addEventListener('click', () => add(s));
        suggest.appendChild(b);
      });
      onChange && onChange(tags.slice());
    }

    function add(raw) {
      const parts = String(raw).split(/[,;\n]/).map((s) => s.trim().replace(/\s+/g, ' ')).filter(Boolean);
      let rejected = false;
      parts.forEach((p) => {
        if (p.length > 40) { rejected = true; return; }
        if (tags.length >= MAX_TAGS) { rejected = true; return; }
        if (tags.some((t) => t.toLowerCase() === p.toLowerCase())) return;
        tags.push(p);
      });
      if (rejected) toast(`Слово не добавлено: максимум ${MAX_TAGS} слов, до 40 символов каждое.`, 'info');
      render();
    }

    function commit() {
      if (input.value.trim()) add(input.value);
      input.value = '';
    }

    box.addEventListener('click', (e) => {
      const rm = e.target.closest('button[data-i]');
      if (rm) {
        tags.splice(Number(rm.dataset.i), 1);
        render();
        input.focus();
      } else if (!e.target.closest('.tag-pill')) {
        input.focus();
      }
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ',') {
        e.preventDefault();
        commit();
      } else if (e.key === 'Backspace' && !input.value && tags.length) {
        tags.pop();
        render();
      }
    });
    input.addEventListener('input', () => {
      if (/[,;]/.test(input.value)) {
        const idx = Math.max(input.value.lastIndexOf(','), input.value.lastIndexOf(';'));
        add(input.value.slice(0, idx));
        input.value = input.value.slice(idx + 1);
      }
    });
    input.addEventListener('blur', commit);
    input.addEventListener('paste', (e) => {
      const text = (e.clipboardData || window.clipboardData)?.getData('text') || '';
      if (/[,;\n]/.test(text)) {
        e.preventDefault();
        add(text);
      }
    });

    tags = initial.slice();
    render();
    return { get value() { return tags.slice(); } };
  }

  /* ======================================================================
     4. СОСТОЯНИЕ И ЭЛЕМЕНТЫ
     ====================================================================== */
  const state = {
    mode: 'offline',          // 'offline' | 'live'
    direction: 'incoming',
    presetIndex: 0,
    tags: ['ЕНТ', 'НИШ'],
    file: null,
    status: 'idle',           // 'idle' | 'loading' | 'done' | 'error'
    result: null,
    sourceName: null,
    error: null,
    tab: 'transcript',
    showNorm: true,
    logLines: [],
    jsonOpen: false,
    runId: 0,                  // токен запуска: ответ на устаревший выбор отбрасывается
    source: 'real',            // 'real' (реальный прогон run_eval.py) | 'preset' (демо-пресет)
    report: null,              // data/metrics_report.json (simulated:false)
    real: {},                  // data/real_samples.json: preset.id -> образец
  };

  const el = {
    fileInput: $('#file-input'),
    dzWrap: $('#dz-wrap'),
    dropzone: $('#dropzone'),
    fileCard: $('#file-card'),
    fileName: $('#file-name'),
    fileSize: $('#file-size'),
    fileType: $('#file-type'),
    fileRemove: $('#file-remove'),
    fileReplace: $('#file-replace'),
    fileError: $('#file-error'),
    tagBox: $('#tag-box'),
    tagInput: $('#tag-input'),
    tagCount: $('#tag-count'),
    tagSuggest: $('#tag-suggest'),
    panelOffline: $('#panel-offline'),
    panelLive: $('#panel-live'),
    liveUrl: $('#live-url'),
    livePing: $('#live-ping'),
    liveStatus: $('#live-status'),
    btnRun: $('#btn-run'),
    runIcon: $('#run-icon'),
    runSpinner: $('#run-spinner'),
    runLabel: $('#run-label'),
    runHint: $('#run-hint'),
    modePillDot: $('#mode-pill-dot'),
    modePillText: $('#mode-pill-text'),
    navApi: $('#nav-api'),
    results: $('#results'),
    resultMeta: $('#result-meta'),
    pTranscript: $('#panel-transcript'),
    pCrm: $('#panel-crm'),
    pMetrics: $('#panel-metrics'),
    jsonWrap: $('#json-wrap'),
    jsonToggle: $('#json-toggle'),
    jsonChev: $('#json-chev'),
    jsonBody: $('#json-body'),
    jsonPre: $('#json-pre'),
    jsonCopy: $('#json-copy'),
    jsonCopyLabel: $('#json-copy-label'),
    player: $('#player-card'),
    audio: $('#audio'),
    plToggle: $('#pl-toggle'),
    plPlay: $('#pl-icon-play'),
    plPause: $('#pl-icon-pause'),
    plTitle: $('#pl-title'),
    plSr: $('#pl-sr'),
    plReal: $('#pl-real'),
    plCur: $('#pl-cur'),
    plDur: $('#pl-dur'),
    plSeek: $('#pl-seek'),
    plDl: $('#pl-dl'),
    plDlLabel: $('#pl-dl-label'),
    plError: $('#pl-error'),
    sourceSwitch: $('#source-switch'),
    footerNote: $('#footer-note'),
  };

  /* ---- Dropdown'ы и теги ------------------------------------------------------ */
  const ddDirection = createDropdown($('#dd-direction'), {
    options: DIRECTIONS,
    value: state.direction,
    onChange: (v) => { state.direction = v; },
  });

  const ddPreset = createDropdown($('#dd-preset'), {
    options: PRESETS.map((p, i) => ({ value: i, label: p.title, description: p.subtitle, icon: p.icon })),
    value: state.presetIndex,
    onChange: (v) => { state.presetIndex = v; resetResult(); refreshSourceUI(); updatePlayer(); updateRunHint(); },
  });

  createTagInput({
    box: el.tagBox,
    input: el.tagInput,
    counter: el.tagCount,
    suggest: el.tagSuggest,
    initial: state.tags,
    onChange: (t) => { state.tags = t; },
  });

  /* ---- Файл: drag & drop + выбор ------------------------------------------------ */
  function showFileError(msg) {
    if (!msg) {
      el.fileError.classList.add('hidden');
      el.fileError.classList.remove('flex');
      el.fileError.innerHTML = '';
      return;
    }
    el.fileError.classList.remove('hidden');
    el.fileError.classList.add('flex');
    el.fileError.innerHTML = `${icon('warn', 'w-4 h-4 mt-0.5 flex-none')}<span>${escapeHtml(msg)}</span>`;
  }

  function setFile(file) {
    const ext = extOf(file.name);
    if (!ALLOWED_EXT.includes(ext)) {
      showFileError(`Формат «.${ext || '?'}» не поддерживается. Допустимо: .ogg, .mp3, .wav`);
      return;
    }
    if (file.size === 0) {
      showFileError('Файл пустой.');
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      showFileError(`Файл слишком большой (${fmtSize(file.size)}). Максимум — 25 МБ.`);
      return;
    }
    showFileError(null);
    state.file = file;
    paintFile();
    updatePlayer();
    updateRunHint();
  }

  function clearFile() {
    state.file = null;
    el.fileInput.value = '';
    showFileError(null);
    paintFile();
    updatePlayer();
    updateRunHint();
  }

  function paintFile() {
    const f = state.file;
    el.dropzone.classList.toggle('hidden', !!f);
    el.fileCard.classList.toggle('hidden', !f);
    el.fileCard.classList.toggle('flex', !!f);
    if (f) {
      el.fileName.textContent = f.name;
      el.fileName.title = f.name;
      el.fileSize.textContent = fmtSize(f.size);
      el.fileType.textContent = extOf(f.name);
    }
  }

  el.dropzone.addEventListener('click', () => el.fileInput.click());
  el.dropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      el.fileInput.click();
    }
  });
  el.fileReplace.addEventListener('click', () => el.fileInput.click());
  el.fileRemove.addEventListener('click', clearFile);
  el.fileInput.addEventListener('change', () => {
    if (el.fileInput.files && el.fileInput.files[0]) setFile(el.fileInput.files[0]);
    el.fileInput.value = '';
  });

  let dragDepth = 0;
  const setOver = (on) => {
    el.dropzone.classList.toggle('is-over', on);
    el.fileCard.classList.toggle('is-over', on);
  };
  el.dzWrap.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; setOver(true); });
  el.dzWrap.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
  el.dzWrap.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) setOver(false); });
  el.dzWrap.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    setOver(false);
    const f = e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) setFile(f);
  });
  // файл, брошенный мимо зоны, не должен «увести» страницу
  ['dragover', 'drop'].forEach((ev) => window.addEventListener(ev, (e) => e.preventDefault()));

  /* Результат относится к выбранному сценарию: при смене сценария/источника/режима экран возвращается в исходное состояние */
  function resetResult() {
    if (state.status === 'idle') return;
    state.runId++;            // запоздавший ответ прежнего запуска будет отброшен
    state.status = 'idle';
    state.result = null;
    state.error = null;
    state.logLines = [];
    setRunButton(false);
    renderAll();
  }

  /* ---- Режимы -------------------------------------------------------------------- */
  function normalizeBaseUrl(raw) {
    let u = String(raw || '').trim();
    if (!u) return '';
    if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
    u = u.replace(/\/+$/, '').replace(/\/(v1\/transcribe|v1|docs|health)$/i, '');
    try {
      const parsed = new URL(u);
      return parsed.origin + parsed.pathname.replace(/\/+$/, '');
    } catch (_) {
      return '';
    }
  }

  const isLocalHost = (url) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(url);

  function setMode(mode) {
    if (mode !== state.mode) resetResult();
    state.mode = mode;
    const live = mode === 'live';
    el.panelOffline.classList.toggle('is-open', !live);
    el.panelLive.classList.toggle('is-open', live);
    el.modePillDot.className = `w-2 h-2 rounded-full ${live ? 'bg-emerald-500' : 'bg-amber-400'}`;
    el.modePillText.textContent = live ? 'Live GPU' : 'Offline Preset';
    if (live) closeAllDropdowns();
    updateNavApi();
    updatePlayer();
    updateRunHint();
  }

  function updateNavApi() {
    const base = state.mode === 'live' ? normalizeBaseUrl(el.liveUrl.value) : '';
    el.navApi.href = base ? `${base}/docs` : DEFAULT_API_DOCS;
  }

  function updateRunHint() {
    let text;
    if (state.mode === 'offline') {
      const real = useReal() ? realFor() : null;
      const gpu = real ? gpuShort(real._gpu) : '';
      text = real
        ? `Offline Preset Mode · отображаются реальные замеры${gpu ? ` ${gpu}` : ''} и аудиозаписи`
        : 'Offline Preset Mode · отображаются эталонные сценарии Umai CRM';
      $('#offline-note').textContent = real
        ? `Реальный прогон: запись и транскрибация получены${real._gpu ? ` на ${real._gpu}` : ''}${real._model ? ` (${real._model}${real.meta && real.meta.compute_type ? `, ${real.meta.compute_type}` : ''})` : ''}. Загруженный файл в этом режиме не анализируется.`
        : state.file
          ? 'Загруженный файл в этом режиме не анализируется — показывается выбранный пресет ответа движка.'
          : 'Аудио не обрабатывается: после «обработки» показывается выбранный пресет. Файл загружать не обязательно.';
    } else {
      const base = normalizeBaseUrl(el.liveUrl.value);
      if (!state.file) text = 'Для Live GPU Mode загрузите аудиофайл и укажите URL сервера';
      else if (!base) text = 'Укажите URL GPU-сервера, чтобы отправить запрос';
      else text = `Файл будет отправлен на ${new URL(base).host}`;
    }
    el.runHint.textContent = text;
  }

  $$('input[name="mode"]').forEach((r) => r.addEventListener('change', () => r.checked && setMode(r.value)));

  el.liveUrl.addEventListener('input', () => {
    safeStorage('set', 'umai.liveUrl', el.liveUrl.value.trim());
    resetLiveStatus();
    updateNavApi();
    updateRunHint();
  });
  el.liveUrl.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); pingServer(); } });
  el.livePing.addEventListener('click', pingServer);

  const LIVE_STATUS_DEFAULT = el.liveStatus.innerHTML;
  function resetLiveStatus() {
    el.liveStatus.className = 'mt-2.5 flex items-start gap-2 text-xs text-slate-500 leading-relaxed';
    el.liveStatus.innerHTML = LIVE_STATUS_DEFAULT;
  }
  function setLiveStatus(kind, text) {
    const palette = { ok: ['text-emerald-700', 'check'], err: ['text-red-600', 'warn'], busy: ['text-slate-500', 'info'] }[kind];
    el.liveStatus.className = `mt-2.5 flex items-start gap-2 text-xs leading-relaxed ${palette[0]}`;
    el.liveStatus.innerHTML = `${icon(palette[1], 'w-4 h-4 mt-px flex-none')}<span>${escapeHtml(text)}</span>`;
  }

  async function pingServer() {
    const base = normalizeBaseUrl(el.liveUrl.value);
    if (!base) {
      setLiveStatus('err', 'Введите корректный URL, например https://your-tunnel.trycloudflare.com');
      el.liveUrl.focus();
      return;
    }
    el.livePing.disabled = true;
    el.livePing.textContent = 'Проверка…';
    setLiveStatus('busy', `Проверяю ${base}/health …`);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
      const res = await fetch(`${base}/health`, { signal: ctrl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = await res.json();
      setLiveStatus('ok', `Сервер отвечает · ${j.model || 'ASR'} · ${j.compute_type || ''} · режим ${j.mode || 'live'}`.replace(/ · +· /g, ' · '));
    } catch (e) {
      const mixed = location.protocol === 'https:' && base.startsWith('http:') && !isLocalHost(base);
      setLiveStatus('err', mixed
        ? 'Браузер блокирует HTTP-адрес со страницы HTTPS (mixed content). Используйте HTTPS-туннель, например Cloudflare Tunnel.'
        : 'Сервер недоступен. Проверьте URL, запущен ли бэкенд и разрешён ли CORS.');
    } finally {
      clearTimeout(timer);
      el.livePing.disabled = false;
      el.livePing.textContent = 'Проверить';
    }
  }

  /* ======================================================================
     4a. РЕАЛЬНЫЕ ДАННЫЕ БЕНЧМАРКА И АУДИОПЛЕЕР
         data/metrics_report.json, data/real_samples.json и assets/audio/*.wav
         создаёт backend/benchmark/run_eval.py. Если файлов нет — работают демо-пресеты.
     ====================================================================== */
  function realFor() {
    return state.real[PRESETS[state.presetIndex].id] || null;
  }

  /* Подписи сценариев в реальном режиме описывают то, что реально звучит в записи (а не демо-пресет) */
  function realOption(smp) {
    const dur = `${Math.round(smp.duration_sec)} с`;
    if (smp.condition === 'pbx_beeps') return { label: 'Гудки АТС 425 Гц', description: `Реальный сигнал · защита от галлюцинаций · ${dur}` };
    if (smp.condition === 'silence_noise') return { label: 'Тишина с шумом', description: `Реальный сигнал · защита от галлюцинаций · ${dur}` };
    const lang = smp.language === 'kk' ? 'Казахская речь' : smp.language === 'ru' ? 'Русская речь' : 'Речь';
    const channel = smp.condition === 'telephony_8khz' ? 'телефония 8 кГц' : '16 кГц';
    return { label: `${lang} · ${channel}`, description: `Реальная запись Google FLEURS · ${dur}` };
  }

  function refreshPresetOptions() {
    ddPreset.setOptions(PRESETS.map((p, i) => {
      const smp = state.source === 'real' ? state.real[p.id] : null;
      const base = smp ? realOption(smp) : { label: p.title, description: p.subtitle };
      return { value: i, icon: p.icon, ...base };
    }));
  }

  /* Короткое имя видеокарты для подписей: «NVIDIA GeForce RTX 4060 8GB» -> «RTX 4060» */
  function gpuShort(label) {
    const m = /RTX\s?\d{4}/i.exec(label || '');
    return m ? m[0].toUpperCase().replace(/RTX\s?/, 'RTX ') : '';
  }
  const useReal = () => state.mode === 'offline' && state.source === 'real' && !!realFor();

  async function fetchJson(path) {
    try {
      const res = await fetch(path, { cache: 'no-cache' });
      if (!res.ok) return null;
      return await res.json();
    } catch (_) {
      return null; // нет файла, file:// или битый JSON — остаёмся на демо-пресетах
    }
  }

  async function loadRealData() {
    const [report, samples] = await Promise.all([fetchJson('data/metrics_report.json'), fetchJson('data/real_samples.json')]);
    if (report && report.simulated === false && report.metrics) state.report = report;
    if (samples && samples.simulated === false && Array.isArray(samples.samples)) {
      samples.samples.forEach((smp) => {
        if (smp && typeof smp.audio === 'string' && Array.isArray(smp.segments) && PRESETS.some((p) => p.id === smp.preset)) {
          state.real[smp.preset] = { ...smp, _gpu: samples.gpu, _model: samples.model };
        }
      });
    }
    renderMetrics();
    refreshSourceUI();
    refreshPresetOptions();
    updatePlayer();
    updateRunHint();
    if (state.report && state.report.gpu) {
      el.footerNote.textContent = `Метрики и аудиозаписи — реальный прогон (${state.report.gpu.label}); поля CRM показаны на эталонных сценариях.`;
    }
  }

  function refreshSourceUI() {
    el.sourceSwitch.classList.toggle('hidden', !realFor());
    $$('[data-source]', el.sourceSwitch).forEach((b) => b.setAttribute('aria-checked', String(b.dataset.source === state.source)));
  }
  el.sourceSwitch.addEventListener('click', (e) => {
    const b = e.target.closest('[data-source]');
    if (!b) return;
    state.source = b.dataset.source;
    resetResult();
    refreshSourceUI();
    refreshPresetOptions();
    updatePlayer();
    updateRunHint();
  });

  /* ---- Плеер ---- */
  let plKey = '';
  let plObjectUrl = null;
  let plSeeking = false;
  const fmtClock = (t) => (Number.isFinite(t) ? fmtTime(t) : '00:00');

  function plError(msg) {
    el.plError.textContent = msg || '';
    el.plError.classList.toggle('hidden', !msg);
  }

  function paintPlayState() {
    const playing = !el.audio.paused && !el.audio.ended;
    el.plPlay.classList.toggle('hidden', playing);
    el.plPause.classList.toggle('hidden', !playing);
    el.plToggle.setAttribute('aria-label', playing ? 'Пауза' : 'Воспроизвести');
  }

  function paintProgress() {
    const dur = el.audio.duration;
    const ratio = Number.isFinite(dur) && dur > 0 ? Math.min(1, el.audio.currentTime / dur) : 0;
    el.plSeek.value = String(Math.round(ratio * 1000));
    el.plSeek.style.setProperty('--p', `${ratio * 100}%`);
    el.plCur.textContent = fmtClock(el.audio.currentTime);
  }

  function updatePlayer() {
    let info = null;
    if (useReal()) {
      const smp = realFor();
      info = { key: `real:${smp.audio}`, url: smp.audio, title: realOption(smp).label, sr: smp.sample_rate_hz, real: true, name: smp.audio.split('/').pop() };
    } else if (state.mode === 'live' && state.file) {
      const f = state.file;
      info = { key: `file:${f.name}:${f.size}:${f.lastModified}`, file: f, title: f.name, sr: null, real: false, name: f.name };
    }
    const key = info ? info.key : '';
    if (key === plKey) return;
    plKey = key;

    el.audio.pause();
    el.audio.removeAttribute('src');
    if (plObjectUrl) { URL.revokeObjectURL(plObjectUrl); plObjectUrl = null; }
    plError('');
    if (!info) {
      el.player.classList.add('hidden');
      el.audio.load();
      return;
    }
    let url = info.url;
    if (info.file) { plObjectUrl = URL.createObjectURL(info.file); url = plObjectUrl; }
    el.audio.src = url;
    el.audio.load();

    el.plTitle.textContent = info.title;
    el.plTitle.title = info.title;
    el.plReal.classList.toggle('hidden', !info.real);
    if (info.sr) {
      const tel = info.sr <= 8000;
      el.plSr.textContent = `${info.sr / 1000} kHz${tel ? ' · телефония' : ''}`;
      el.plSr.className = `flex-none badge ${tel ? 'bg-amber-50 text-amber-700 border-amber-200' : 'bg-slate-100 text-slate-600 border-slate-200'}`;
    } else {
      el.plSr.className = 'hidden';
    }
    el.plDl.href = url;
    el.plDl.setAttribute('download', info.name);
    el.plDlLabel.textContent = (extOf(info.name) || 'wav').toUpperCase();
    el.plDur.textContent = '00:00';
    paintProgress();
    paintPlayState();
    el.player.classList.remove('hidden');
  }

  el.plToggle.addEventListener('click', async () => {
    if (!el.audio.getAttribute('src')) return;
    if (el.audio.paused) {
      try { await el.audio.play(); plError(''); }
      catch (_) { plError('Браузер не смог воспроизвести этот файл.'); }
    } else {
      el.audio.pause();
    }
  });
  el.audio.addEventListener('loadedmetadata', () => { el.plDur.textContent = Number.isFinite(el.audio.duration) ? fmtTime(Math.round(el.audio.duration)) : '00:00'; });
  el.audio.addEventListener('timeupdate', () => { if (!plSeeking) paintProgress(); });
  ['play', 'pause', 'ended'].forEach((ev) => el.audio.addEventListener(ev, () => { paintPlayState(); if (ev === 'ended') paintProgress(); }));
  el.audio.addEventListener('error', () => {
    if (el.audio.getAttribute('src')) plError('Не удалось загрузить аудиофайл. Если вы запускаете стенд из файловой системы, откройте его через веб-сервер.');
  });
  el.plSeek.addEventListener('pointerdown', () => { plSeeking = true; });
  el.plSeek.addEventListener('input', () => {
    const dur = el.audio.duration;
    if (!Number.isFinite(dur) || dur <= 0) return;
    el.audio.currentTime = (Number(el.plSeek.value) / 1000) * dur;
    paintProgress();
  });
  ['pointerup', 'change', 'blur'].forEach((ev) => el.plSeek.addEventListener(ev, () => { plSeeking = false; }));

  /* ======================================================================
     5. ЗАПУСК РАСПОЗНАВАНИЯ
     ====================================================================== */
  function setRunButton(loading) {
    el.btnRun.disabled = loading;
    el.btnRun.classList.toggle('is-loading', loading);
    el.runIcon.classList.toggle('hidden', loading);
    el.runSpinner.classList.toggle('hidden', !loading);
    el.runLabel.textContent = loading ? 'Обработка (GPU)...' : 'Запустить распознавание';
    el.btnRun.setAttribute('aria-busy', String(loading));
  }

  function appendLog(text, ms) {
    const line = { text, t: (ms / 1000).toFixed(1) };
    state.logLines.push(line);
    const box = $('#proc-log');
    if (box) box.insertAdjacentHTML('beforeend', logLineHtml(line));
  }

  const logLineHtml = (l) =>
    `<div class="log-line flex gap-3"><span class="text-slate-400 flex-none">+${l.t}s</span><span class="text-slate-700">${escapeHtml(l.text)}</span></div>`;

  async function runOffline() {
    const preset = PRESETS[state.presetIndex];
    const t0 = performance.now();
    const step = OFFLINE_DELAY_MS / PIPELINE_LOG.length;
    // имитация загрузки: 1.5 секунды со спиннером и «живым» логом конвейера
    for (let i = 0; i < PIPELINE_LOG.length; i++) {
      appendLog(PIPELINE_LOG[i], performance.now() - t0);
      await sleep(step);
    }
    const real = useReal() ? realFor() : null;
    if (real) {
      return {
        sourceName: real.audio.split('/').pop(),
        data: {
          job_id: `job_${randHex(12)}`,
          status: 'completed',
          direction: state.direction,
          vocabulary: state.tags.slice(),
          created_at: new Date().toISOString(),
          no_speech: !!real.no_speech,
          message: real.message || null,
          segments: clone(real.segments),
          entities: null,
          crm_skipped: true, // реальный бенчмарк оценивает ASR; извлечение CRM в нём не выполнялось
          meta: real.meta ? clone(real.meta) : null,
          real: { reference: real.reference, baseline: real.baseline, cascade: real.cascade, gpu: real._gpu, model: real._model, condition: real.condition, sample_id: real.sample_id },
        },
      };
    }
    const resp = clone(preset.response);
    Object.assign(resp, {
      job_id: `job_${randHex(12)}`,
      status: 'completed',
      direction: state.direction,
      vocabulary: state.tags.slice(),
      created_at: new Date().toISOString(),
    });
    return { data: resp, sourceName: preset.file.name };
  }

  async function runLive() {
    const base = normalizeBaseUrl(el.liveUrl.value);
    const t0 = performance.now();
    let logIdx = 0;
    const ticker = setInterval(() => {
      if (logIdx < PIPELINE_LOG.length) appendLog(PIPELINE_LOG[logIdx++], performance.now() - t0);
    }, 900);

    const fd = new FormData();
    fd.append('file', state.file, state.file.name);
    fd.append('direction', state.direction);
    fd.append('vocabulary', state.tags.join(', '));

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), LIVE_TIMEOUT_MS);
    appendLog(`POST ${base}/v1/transcribe`, 0);
    try {
      let res;
      try {
        res = await fetch(`${base}/v1/transcribe`, { method: 'POST', body: fd, signal: ctrl.signal });
      } catch (e) {
        if (e.name === 'AbortError') throw new Error('Превышено время ожидания ответа (120 с).');
        const mixed = location.protocol === 'https:' && base.startsWith('http:') && !isLocalHost(base);
        throw new Error(mixed
          ? 'Браузер заблокировал HTTP-запрос со страницы HTTPS (mixed content). Используйте HTTPS-адрес, например Cloudflare Tunnel.'
          : 'Не удалось подключиться к серверу. Проверьте URL, что бэкенд запущен и CORS разрешён.');
      }
      if (!res.ok) {
        let detail = '';
        try {
          const j = await res.json();
          detail = typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail || j);
        } catch (_) { /* тело не JSON */ }
        throw new Error(`Сервер вернул ${res.status}${detail ? `: ${detail}` : ''}`);
      }
      let data;
      try { data = await res.json(); } catch (_) { throw new Error('Сервер вернул ответ не в формате JSON.'); }
      appendLog('Ответ получен', performance.now() - t0);
      return { data, sourceName: state.file.name };
    } finally {
      clearTimeout(timer);
      clearInterval(ticker);
    }
  }

  /* Приводим любой ответ сервера к предсказуемой форме, чтобы рендер не падал */
  function normalizeResult(d) {
    const r = d && typeof d === 'object' ? d : {};
    return {
      ...r,
      job_id: r.job_id || `job_${randHex(12)}`,
      status: r.status || 'completed',
      vocabulary: Array.isArray(r.vocabulary) ? r.vocabulary : [],
      no_speech: !!r.no_speech,
      message: r.message || null,
      segments: Array.isArray(r.segments) ? r.segments.map((s, i) => ({
        id: s.id ?? i + 1,
        speaker: s.speaker || 'Спикер',
        start: Number(s.start) || 0,
        end: Number(s.end) || 0,
        lang: String(s.lang || '').toLowerCase(),
        text: s.text ?? s.text_raw ?? '',
        text_raw: s.text_raw ?? s.text ?? '',
      })) : [],
      entities: r.entities && typeof r.entities === 'object' ? r.entities : null,
      meta: r.meta && typeof r.meta === 'object' ? r.meta : null,
    };
  }

  /* Кнопка «Запустить» внизу левой колонки, результаты — сверху справа: подводим экран к результатам */
  function revealResults() {
    const top = el.results.getBoundingClientRect().top;
    if (top < 72 || top > window.innerHeight * 0.45) el.results.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function run(opts = {}) {
    if (state.status === 'loading') return;

    if (state.mode === 'live') {
      if (!state.file) {
        showFileError('Для Live GPU Mode необходимо загрузить аудиофайл.');
        toast('Загрузите аудиофайл (.ogg, .mp3, .wav), чтобы отправить его на GPU-сервер.', 'error', 'Нет файла');
        el.dropzone.focus();
        return;
      }
      if (!normalizeBaseUrl(el.liveUrl.value)) {
        toast('Укажите URL GPU-сервера, например адрес Cloudflare Tunnel.', 'error', 'Нет адреса сервера');
        el.liveUrl.focus();
        return;
      }
    }

    const myRun = ++state.runId;
    state.status = 'loading';
    state.error = null;
    state.result = null;
    state.logLines = [];
    setRunButton(true);
    setTab(opts.tab || 'transcript');
    renderAll();
    revealResults();

    try {
      const { data, sourceName } = state.mode === 'offline' ? await runOffline() : await runLive();
      if (myRun !== state.runId) return; // выбор изменился, пока шла обработка
      state.result = normalizeResult(data);
      state.sourceName = sourceName;
      state.status = 'done';
    } catch (err) {
      if (myRun !== state.runId) return;
      state.error = err && err.message ? err.message : 'Неизвестная ошибка';
      state.status = 'error';
      toast(state.error, 'error', 'Ошибка распознавания');
    } finally {
      if (myRun === state.runId) {
        setRunButton(false);
        renderAll();
      }
    }
  }

  el.btnRun.addEventListener('click', () => run());

  /* ======================================================================
     6. РЕНДЕР
     ====================================================================== */

  /* ---- Табы ---------------------------------------------------------------------- */
  const TABS = ['transcript', 'crm', 'metrics'];
  function setTab(name, focus = false) {
    state.tab = name;
    TABS.forEach((t) => {
      const btn = $(`#tab-${t}`);
      const sel = t === name;
      btn.setAttribute('aria-selected', String(sel));
      btn.tabIndex = sel ? 0 : -1;
      $(`#panel-${t}`).classList.toggle('hidden', !sel);
      if (sel && focus) btn.focus();
    });
  }
  $$('[role="tab"]').forEach((btn) => {
    btn.addEventListener('click', () => setTab(btn.dataset.tab));
    btn.addEventListener('keydown', (e) => {
      const i = TABS.indexOf(btn.dataset.tab);
      if (e.key === 'ArrowRight') { e.preventDefault(); setTab(TABS[(i + 1) % TABS.length], true); }
      if (e.key === 'ArrowLeft') { e.preventDefault(); setTab(TABS[(i + TABS.length - 1) % TABS.length], true); }
      if (e.key === 'Home') { e.preventDefault(); setTab(TABS[0], true); }
      if (e.key === 'End') { e.preventDefault(); setTab(TABS[TABS.length - 1], true); }
    });
  });

  /* ---- Плейсхолдеры состояний ---------------------------------------------------- */
  function placeholderHtml(kind, which) {
    if (kind === 'idle') {
      const copy = which === 'crm'
        ? { ic: 'clipboard', title: 'Карточка CRM заполнится автоматически', text: 'После распознавания здесь появятся 7 полей CRM. У каждого найденного значения — цитата из разговора с таймкодом.', chips: ['Quote Grounding', 'Цитата и таймкод', 'null, если не сказано'] }
        : { ic: 'chat', title: 'Результаты распознавания появятся здесь', text: 'Выберите режим и сценарий слева и нажмите «Запустить распознавание». В Offline Preset Mode загружать файл не обязательно.', chips: ['Диаризация по ролям', 'Языковые метки [KK] / [RU]', 'Нормализация чисел'] };
      return `
        <div class="py-10 sm:py-14 text-center">
          <span class="mx-auto grid place-items-center w-16 h-16 rounded-2xl bg-slate-100 text-slate-400 mb-5">${icon(copy.ic, 'w-8 h-8')}</span>
          <h3 class="font-display font-bold text-lg text-slate-900">${copy.title}</h3>
          <p class="mt-2 mx-auto max-w-md text-sm text-slate-500 leading-relaxed">${copy.text}</p>
          <div class="mt-5 flex flex-wrap justify-center gap-2">
            ${copy.chips.map((c) => `<span class="inline-flex items-center h-7 px-3 rounded-full bg-slate-50 border border-slate-200 text-xs font-medium text-slate-600">${c}</span>`).join('')}
          </div>
        </div>`;
    }

    if (kind === 'loading') {
      return `
        <div aria-live="polite">
          <div class="flex items-center gap-3 mb-5">
            <span class="grid place-items-center w-10 h-10 rounded-xl bg-blue-50 text-blue-600">${icon('spinner', 'w-5 h-5 animate-spin')}</span>
            <div>
              <p class="font-display font-bold text-slate-900">Обработка на GPU…</p>
              <p class="text-xs text-slate-500">${state.mode === 'live' ? 'Ожидание ответа сервера' : 'Имитация инференса Offline Preset Mode'}</p>
            </div>
          </div>
          <div class="rounded-xl border border-slate-200 bg-slate-50 p-4 mono text-xs leading-relaxed space-y-1.5 min-h-[7.5rem]" id="proc-log">
            ${state.logLines.map(logLineHtml).join('')}
          </div>
          <div class="mt-5 space-y-3" aria-hidden="true">
            <div class="skeleton h-12 w-[78%]"></div>
            <div class="skeleton h-12 w-[64%] ml-auto"></div>
            <div class="skeleton h-12 w-[72%]"></div>
          </div>
        </div>`;
    }

    // error
    return `
      <div class="py-8 text-center">
        <span class="mx-auto grid place-items-center w-16 h-16 rounded-2xl bg-red-50 text-red-500 mb-5">${icon('warn', 'w-8 h-8')}</span>
        <h3 class="font-display font-bold text-lg text-slate-900">Не удалось выполнить распознавание</h3>
        <p class="mt-2 mx-auto max-w-md text-sm text-slate-600 leading-relaxed break-words">${escapeHtml(state.error)}</p>
        <div class="mt-6 flex flex-wrap justify-center gap-2">
          <button type="button" data-action="retry" class="h-10 px-4 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 transition">Повторить</button>
          <button type="button" data-action="goto-offline" class="h-10 px-4 rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50 transition">Переключиться на Offline Preset</button>
        </div>
      </div>`;
  }

  /* ---- Словарь: подсветка и нормализация -------------------------------------------- */
  let vocabRe = null;
  function buildVocabRegex(words) {
    const terms = (words || [])
      .filter(Boolean)
      .map((t) => escapeHtml(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .sort((a, b) => b.length - a.length);
    vocabRe = terms.length
      ? new RegExp(`(^|[^\\p{L}\\p{N}])(${terms.join('|')})(?![\\p{L}\\p{N}])`, 'giu')
      : null;
  }

  function hl(text) {
    const s = escapeHtml(text);
    return vocabRe ? s.replace(vocabRe, (m, pre, term) => `${pre}<span class="vocab-hit">${term}</span>`) : s;
  }

  function countVocabHits(segments) {
    if (!vocabRe) return 0;
    return segments.reduce((n, s) => n + (escapeHtml(s.text).match(vocabRe) || []).length, 0);
  }

  /* Пословный LCS-diff: подсвечивает в нормализованном тексте то, что изменилось относительно text_raw */
  function diffHtml(raw, norm) {
    const a = raw.split(/\s+/).filter(Boolean);
    const b = norm.split(/\s+/).filter(Boolean);
    const n = a.length;
    const m = b.length;
    const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    const out = [];
    let i = 0;
    let j = 0;
    let rawGap = [];
    let normGap = [];
    const flush = () => {
      if (normGap.length) {
        const was = rawGap.length ? `Было: ${rawGap.join(' ')}` : 'Нормализовано';
        out.push(`<mark class="norm" title="${escapeHtml(was)}">${hl(normGap.join(' '))}</mark>`);
      }
      rawGap = [];
      normGap = [];
    };
    while (i < n && j < m) {
      if (a[i] === b[j]) { flush(); out.push(hl(b[j])); i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) rawGap.push(a[i++]);
      else normGap.push(b[j++]);
    }
    while (i < n) rawGap.push(a[i++]);
    while (j < m) normGap.push(b[j++]);
    flush();
    return out.join(' ');
  }

  /* ---- Вкладка 1: транскрипт ----------------------------------------------------------- */
  function langBadge(lang) {
    const l = (lang || '').toLowerCase();
    const cls = l === 'kk' ? 'badge-kk' : l === 'ru' ? 'badge-ru' : 'badge-client';
    return `<span class="badge ${cls}">[${escapeHtml((l || '??').toUpperCase())}]</span>`;
  }

  function segmentHtml(seg, idx) {
    const admin = isAdmin(seg.speaker);
    const changed = seg.text !== seg.text_raw;
    const body = state.showNorm
      ? (changed ? diffHtml(seg.text_raw, seg.text) : hl(seg.text))
      : hl(seg.text_raw);
    return `
      <article class="msg ${admin ? 'msg-admin' : 'msg-client'}" style="animation-delay:${Math.min(idx, 12) * 45}ms">
        <div class="msg-head flex items-center flex-wrap gap-2">
          <span class="badge ${admin ? 'badge-admin' : 'badge-client'}">${escapeHtml(seg.speaker)}</span>
          <span class="timecode">${fmtTime(seg.start)} - ${fmtTime(seg.end)}</span>
          ${langBadge(seg.lang)}
        </div>
        <p class="bubble">${body}</p>
      </article>`;
  }

  function renderChat(animate = true) {
    const box = $('#chat-list');
    if (!box || !state.result) return;
    box.classList.toggle('no-anim', !animate);
    box.innerHTML = state.result.segments.map(segmentHtml).join('');
  }

  function langShare(segments) {
    const dur = {};
    segments.forEach((s) => {
      const d = Math.max(0.01, s.end - s.start);
      dur[s.lang || '??'] = (dur[s.lang || '??'] || 0) + d;
    });
    const total = Object.values(dur).reduce((a, b) => a + b, 0) || 1;
    return Object.entries(dur)
      .sort((a, b) => b[1] - a[1])
      .map(([lang, d]) => ({ lang, pct: (d / total) * 100 }));
  }

  function noSpeechBaselineHtml(r) {
    if (!r.real || !r.real.baseline) return '';
    const bt = (r.real.baseline.text || '').trim();
    return bt
      ? `<div class="mt-5 mx-auto max-w-lg rounded-xl border border-red-200 bg-red-50/70 p-4 text-left">
           <p class="text-[11px] font-bold uppercase tracking-[.12em] text-red-700">Без каскада (baseline Whisper)</p>
           <p class="mt-1.5 text-sm text-slate-800">Выдал бы в CRM текст: <span class="font-semibold">«${escapeHtml(bt)}»</span></p>
         </div>`
      : `<div class="mt-5 mx-auto max-w-lg rounded-xl border border-slate-200 bg-white p-4 text-left">
           <p class="text-[11px] font-bold uppercase tracking-[.12em] text-slate-500">Без каскада (baseline Whisper)</p>
           <p class="mt-1.5 text-sm text-slate-700">На этой записи baseline тоже промолчал — подробности в разделе метрик.</p>
         </div>`;
  }

  function realInfoHtml(r) {
    const x = r.real;
    if (!x) return '';
    const b = x.baseline || {};
    const c = x.cascade || {};
    const fmt = (v) => (typeof v === 'number' ? `${v.toFixed(1)}%` : '—');
    const row = (label, text, wer) => `
      <div>
        <p class="flex items-center justify-between gap-3 text-[11px] font-bold uppercase tracking-[.1em] text-slate-500"><span>${label}</span>${wer ? `<span class="mono normal-case tracking-normal font-semibold text-slate-700">WER ${wer}</span>` : ''}</p>
        <p class="mt-1 text-sm text-slate-800 leading-relaxed break-words">${text ? escapeHtml(text) : '<span class="text-slate-400">— пусто</span>'}</p>
      </div>`;
    return `
      <details class="mb-5 rounded-xl border border-slate-200 bg-slate-50/70">
        <summary class="flex items-center justify-between gap-3 px-4 min-h-[2.75rem] text-sm font-semibold text-slate-700">
          <span class="inline-flex items-center gap-2">${icon('shield', 'w-4 h-4 text-emerald-600')}Сверка с эталоном FLEURS</span>
          <span class="flex items-center gap-3 text-xs font-medium text-slate-500"><span class="hidden sm:inline">каскад ${fmt(c.wer_pct)} · baseline ${fmt(b.wer_pct)}</span>${icon('chevron', 'w-4 h-4 sum-chev')}</span>
        </summary>
        <div class="px-4 pb-4 space-y-3.5">
          ${row('Эталон', x.reference, '')}
          ${row('Наш каскад (Silero VAD + маска kk/ru)', c.text, fmt(c.wer_pct))}
          ${row('Baseline (Whisper без VAD)', b.text, fmt(b.wer_pct))}
          <p class="text-[11px] text-slate-400 leading-relaxed">Реальные данные: числа не нормализуются (ITN), диаризация не применялась — единственный говорящий показан как «Клиент».</p>
        </div>
      </details>`;
  }

  function renderTranscript() {
    const p = el.pTranscript;
    if (state.status === 'idle') { p.innerHTML = placeholderHtml('idle', 'transcript'); return; }
    if (state.status === 'loading') { p.innerHTML = placeholderHtml('loading'); return; }
    if (state.status === 'error') { p.innerHTML = placeholderHtml('error'); return; }

    const r = state.result;
    if (r.no_speech || r.segments.length === 0) {
      const vad = r.meta && typeof r.meta.vad_speech_ratio === 'number' ? `${Math.round(r.meta.vad_speech_ratio * 100)}%` : '0%';
      p.innerHTML = `
        <div class="rounded-2xl border border-amber-200 bg-gradient-to-b from-amber-50 to-white p-6 sm:p-8 text-center">
          <span class="mx-auto grid place-items-center w-16 h-16 rounded-2xl bg-amber-100 text-amber-600 mb-5">${icon('mute', 'w-8 h-8')}</span>
          <p class="text-[11px] font-bold uppercase tracking-[.14em] text-amber-700">Защита от галлюцинаций сработала</p>
          <h3 class="mt-2 font-display font-extrabold text-xl sm:text-2xl text-slate-900 leading-snug">${escapeHtml(r.message || 'Речь не обнаружена. Whisper large-v3 отфильтрован каскадом VAD.')}</h3>
          <p class="mt-3 mx-auto max-w-lg text-sm text-slate-600 leading-relaxed">В записи только тишина, гудки АТС или шум. Распознавание не запускалось, поэтому ложный текст не попадёт в CRM.</p>
          ${noSpeechBaselineHtml(r)}
          <dl class="mt-6 grid grid-cols-3 gap-3 max-w-md mx-auto text-left">
            <div class="rounded-xl bg-white border border-amber-100 p-3"><dt class="text-[11px] text-slate-500">Доля речи (VAD)</dt><dd class="mono font-semibold text-slate-900 mt-1">${vad}</dd></div>
            <div class="rounded-xl bg-white border border-amber-100 p-3"><dt class="text-[11px] text-slate-500">Реплик</dt><dd class="mono font-semibold text-slate-900 mt-1">0</dd></div>
            <div class="rounded-xl bg-white border border-amber-100 p-3"><dt class="text-[11px] text-slate-500">Статус</dt><dd class="mono font-semibold text-slate-900 mt-1">no_speech</dd></div>
          </dl>
        </div>`;
      return;
    }

    buildVocabRegex(r.vocabulary);
    const hits = countVocabHits(r.segments);
    const speakers = new Set(r.segments.map((s) => s.speaker)).size;
    const shares = langShare(r.segments);
    const hasNorm = r.segments.some((s) => s.text !== s.text_raw);

    p.innerHTML = `
      <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-5">
        <div class="min-w-0">
          <h3 class="font-display font-bold text-lg text-slate-900">Диалог</h3>
          <div class="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
            <span>${r.segments.length} ${plural(r.segments.length, 'реплика', 'реплики', 'реплик')}</span>
            <span>${speakers} ${plural(speakers, 'говорящий', 'говорящих', 'говорящих')}</span>
            ${hits ? `<span class="inline-flex items-center gap-1.5"><span class="vocab-hit !px-1.5">словарь</span>${hits} ${plural(hits, 'совпадение', 'совпадения', 'совпадений')}</span>` : ''}
          </div>
        </div>
        <div class="flex-none sm:text-right">
          <div class="flex items-center gap-3 sm:justify-end">
            <span id="norm-label" class="text-sm font-semibold text-slate-700 select-none cursor-pointer">Показать нормализацию</span>
            <button id="norm-switch" type="button" role="switch" class="switch" aria-checked="${state.showNorm}" aria-labelledby="norm-label"></button>
          </div>
          ${hasNorm ? '' : '<p class="mt-1.5 text-[11px] text-slate-400">В этой записи нет чисел для нормализации</p>'}
        </div>
      </div>

      <div class="mb-5">
        <div class="flex h-2 rounded-full overflow-hidden bg-slate-100" role="img" aria-label="Доля языков по длительности">
          ${shares.map((s) => `<span style="width:${s.pct.toFixed(1)}%" class="${s.lang === 'kk' ? 'bg-teal-400' : s.lang === 'ru' ? 'bg-violet-400' : 'bg-slate-300'}"></span>`).join('')}
        </div>
        <div class="mt-2 flex flex-wrap gap-x-4 gap-y-1 mono text-[11px] text-slate-500">
          ${shares.map((s) => `<span class="inline-flex items-center gap-1.5"><span class="w-2 h-2 rounded-full ${s.lang === 'kk' ? 'bg-teal-400' : s.lang === 'ru' ? 'bg-violet-400' : 'bg-slate-300'}"></span>[${escapeHtml(s.lang.toUpperCase())}] ${Math.round(s.pct)}%</span>`).join('')}
          ${hasNorm ? `<span id="norm-legend" class="inline-flex items-center gap-1.5" ${state.showNorm ? '' : 'style="display:none"'}><mark class="norm !px-1">12</mark>нормализовано</span>` : ''}
        </div>
      </div>

      ${realInfoHtml(r)}
      <div id="chat-list" class="flex flex-col gap-4 lg:max-h-[680px] lg:overflow-y-auto lg:pr-2 pb-1"></div>`;
    renderChat();

    const sw = $('#norm-switch');
    const toggle = () => {
      state.showNorm = !state.showNorm;
      sw.setAttribute('aria-checked', String(state.showNorm));
      renderChat(false);
      const legend = $('#norm-legend');
      if (legend) legend.style.display = state.showNorm ? '' : 'none';
    };
    sw.addEventListener('click', toggle);
    $('#norm-label').addEventListener('click', toggle);
  }

  /* ---- Вкладка 2: CRM + Quote Grounding --------------------------------------------------- */
  function getField(entities, key) {
    const f = entities ? entities[key] : null;
    if (f == null) return { value: null, evidence: null, start: null };
    if (typeof f === 'string') return { value: f, evidence: null, start: null };
    return { value: f.value ?? null, evidence: f.evidence ?? null, start: f.start ?? null };
  }

  function segmentAt(segments, t) {
    if (typeof t !== 'number') return null;
    return segments.find((s) => t >= s.start - 0.05 && t <= s.end + 0.05) || null;
  }

  function crmCardHtml(def, field, segments, idx) {
    const filled = field.value !== null && field.value !== '';
    const seg = filled ? segmentAt(segments, field.start) : null;
    const hasQuote = filled && field.evidence;

    const tip = hasQuote
      ? `
        <span class="tip-wrap">
          <button type="button" class="tip-trigger" aria-describedby="tip-${idx}">${icon('quote', 'w-4 h-4')}Показать цитату</button>
          <span id="tip-${idx}" role="tooltip" class="tip">
            <span class="block text-[10px] font-bold uppercase tracking-[.12em] text-slate-400 mb-1.5">Цитата из разговора</span>
            <span class="tip-quote block">«${escapeHtml(field.evidence)}»</span>
            <span class="tip-meta">
              <span class="inline-flex items-center gap-1">${icon('clock', 'w-3.5 h-3.5')}Таймкод <b>${typeof field.start === 'number' ? fmtTime(field.start) : '—'}</b></span>
              ${seg ? `<span>${escapeHtml(seg.speaker)}</span><span class="mono">[${escapeHtml(seg.lang.toUpperCase())}]</span>` : ''}
            </span>
          </span>
        </span>`
      : '';

    return `
      <div class="crm-card rounded-2xl border ${filled ? 'border-slate-200 bg-white' : 'border-dashed border-slate-200 bg-slate-50/60'} p-4 ${idx === CRM_FIELDS.length - 1 ? 'sm:col-span-2' : ''}" style="animation:fade-up .35s ease both;animation-delay:${idx * 40}ms">
        <div class="flex items-center gap-2.5">
          <span class="grid place-items-center w-8 h-8 rounded-lg flex-none ${filled ? 'bg-blue-50 text-blue-600' : 'bg-slate-100 text-slate-400'}">${icon(def.icon, 'w-[18px] h-[18px]')}</span>
          <span class="text-xs font-bold uppercase tracking-[.08em] text-slate-500">${def.label}</span>
          ${filled ? `<span class="ml-auto inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600">${icon('check', 'w-3.5 h-3.5')}найдено</span>` : ''}
        </div>
        <p class="mt-3 text-[15px] leading-snug ${filled ? 'font-semibold text-slate-900' : 'text-slate-400'}">${filled ? escapeHtml(field.value) : 'Не упоминалось в разговоре'}</p>
        ${tip ? `<div class="mt-2.5">${tip}</div>` : ''}
      </div>`;
  }

  function renderCrm() {
    const p = el.pCrm;
    if (state.status === 'idle') { p.innerHTML = placeholderHtml('idle', 'crm'); return; }
    if (state.status === 'loading') { p.innerHTML = placeholderHtml('loading'); return; }
    if (state.status === 'error') { p.innerHTML = placeholderHtml('error'); return; }

    const r = state.result;
    if (r.no_speech || r.segments.length === 0) {
      p.innerHTML = `
        <div class="py-10 text-center">
          <span class="mx-auto grid place-items-center w-16 h-16 rounded-2xl bg-slate-100 text-slate-400 mb-5">${icon('clipboard', 'w-8 h-8')}</span>
          <h3 class="font-display font-bold text-lg text-slate-900">Извлекать нечего</h3>
          <p class="mt-2 mx-auto max-w-md text-sm text-slate-500 leading-relaxed">Речь не обнаружена, поэтому ни одно поле CRM не заполнено — карточка клиента останется чистой.</p>
        </div>`;
      return;
    }

    if (r.crm_skipped) {
      p.innerHTML = `
        <div class="py-10 text-center">
          <span class="mx-auto grid place-items-center w-16 h-16 rounded-2xl bg-slate-100 text-slate-400 mb-5">${icon('clipboard', 'w-8 h-8')}</span>
          <h3 class="font-display font-bold text-lg text-slate-900">Поля CRM показаны на эталонном сценарии</h3>
          <p class="mt-2 mx-auto max-w-md text-sm text-slate-500 leading-relaxed">Реальная запись демонстрирует качество распознавания речи. Автоматическое заполнение 7 полей CRM с цитатами-подтверждениями показано на эталонном сценарии Umai CRM.</p>
          <button type="button" data-action="use-preset-source" class="mt-6 h-10 px-5 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 transition">Открыть эталонный сценарий</button>
        </div>`;
      return;
    }

    const fields = CRM_FIELDS.map((d) => ({ def: d, field: getField(r.entities, d.key) }));
    const filledCount = fields.filter((f) => f.field.value).length;
    p.innerHTML = `
      <div class="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 mb-5">
        <div>
          <h3 class="font-display font-bold text-lg text-slate-900">Извлечённые данные CRM</h3>
          <p class="mt-1 text-xs text-slate-500 leading-relaxed max-w-md">У каждого значения есть источник. Наведите на «Показать цитату», чтобы увидеть дословную фразу и таймкод.</p>
        </div>
        <div class="flex items-center gap-3 flex-none">
          <div class="h-2 w-28 rounded-full bg-slate-100 overflow-hidden"><div class="h-full rounded-full bg-blue-600" style="width:${(filledCount / CRM_FIELDS.length) * 100}%"></div></div>
          <span class="mono text-xs font-semibold text-slate-700">${filledCount} / ${CRM_FIELDS.length} полей</span>
        </div>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        ${fields.map((f, i) => crmCardHtml(f.def, f.field, r.segments, i)).join('')}
      </div>`;
  }

  /* Tooltip: позиционирование (вверх/вправо при нехватке места) и тап на мобильных */
  function positionTip(wrap) {
    const tip = $('.tip', wrap);
    if (!tip) return;
    tip.classList.remove('up', 'right');
    const r = wrap.getBoundingClientRect();
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    if (window.innerHeight - r.bottom < h + 20 && r.top > h + 20) tip.classList.add('up');
    if (r.left + w > window.innerWidth - 12) tip.classList.add('right');
  }

  document.addEventListener('mouseover', (e) => {
    const wrap = e.target.closest && e.target.closest('.tip-wrap');
    if (wrap) positionTip(wrap);
  });
  document.addEventListener('focusin', (e) => {
    const wrap = e.target.closest && e.target.closest('.tip-wrap');
    if (wrap) positionTip(wrap);
  });
  document.addEventListener('click', (e) => {
    const trigger = e.target.closest && e.target.closest('.tip-trigger');
    $$('.tip-wrap.open').forEach((w) => {
      if (!trigger || w !== trigger.parentElement) {
        w.classList.remove('open');
        w.closest('.crm-card')?.classList.remove('has-open');
      }
    });
    if (trigger) {
      const wrap = trigger.parentElement;
      positionTip(wrap);
      const open = wrap.classList.toggle('open');
      wrap.closest('.crm-card')?.classList.toggle('has-open', open);
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') $$('.tip-wrap.open').forEach((w) => w.classList.remove('open'));
  });

  /* ---- Вкладка 3: метрики ТЗ -------------------------------------------------------------------- */
  function renderMetricsDemo() {
    el.pMetrics.innerHTML = `
      <div class="mb-5">
        <h3 class="font-display font-bold text-lg text-slate-900">Целевые показатели приёмки</h3>
        <p class="mt-1 text-xs text-slate-500 leading-relaxed">Критерии из ТЗ, раздел 8.1 «Порядок испытаний»: пороги, которым движок должен соответствовать на приёмочных испытаниях.</p>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        ${TARGET_METRICS.map((m, i) => `
          <div class="relative rounded-2xl border border-slate-200 bg-white p-5 overflow-hidden" style="animation:fade-up .35s ease both;animation-delay:${i * 60}ms">
            <span class="absolute inset-y-0 left-0 w-1 bg-emerald-500" aria-hidden="true"></span>
            <div class="flex items-start justify-between gap-3">
              <span class="text-xs font-bold uppercase tracking-[.1em] text-slate-500">${m.short}</span>
              <span class="inline-flex items-center gap-1.5 h-6 pl-1.5 pr-2.5 rounded-full bg-emerald-50 border border-emerald-200 text-[11px] font-bold text-emerald-700 whitespace-nowrap">
                <span class="grid place-items-center w-4 h-4 rounded-full bg-emerald-500 text-white">${icon('check', 'w-2.5 h-2.5')}</span>Выполнено · демо
              </span>
            </div>
            <p class="mt-3 font-display font-extrabold text-4xl tracking-tight text-slate-900">${m.threshold}</p>
            <p class="mt-1 font-display font-bold text-sm text-slate-800">${m.title}</p>
            <p class="mt-1.5 text-xs text-slate-500 leading-relaxed">${m.desc}</p>
          </div>`).join('')}
      </div>

      <div class="mt-7">
        <div class="flex items-center justify-between gap-3 mb-3">
          <h4 class="font-display font-bold text-sm text-slate-900">Демо-прогон <span class="mono font-medium text-slate-500">run_eval.py</span></h4>
          <span class="text-[11px] font-semibold text-slate-500 inline-flex items-center gap-1.5"><span class="pulse-dot"></span>FLEURS kk_kz + ru_ru · 8 кГц</span>
        </div>
        <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
          ${DEMO_RUN.map((m) => `
            <div class="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
              <p class="text-[11px] font-semibold text-slate-500">${m.label}</p>
              <p class="mt-1 mono font-semibold text-xl text-slate-900">${m.value}</p>
              <p class="mt-0.5 text-[11px] text-slate-400">${m.hint}</p>
            </div>`).join('')}
        </div>
        <div class="mt-4 rounded-xl border border-slate-200 bg-white p-4 flex items-start gap-3">
          <span class="grid place-items-center w-8 h-8 rounded-lg bg-slate-100 text-slate-500 flex-none">${icon('code', 'w-[18px] h-[18px]')}</span>
          <div class="min-w-0 text-xs text-slate-500 leading-relaxed">
            <p>Значения — результат симуляции скрипта бенчмарка для демонстрации формата отчёта; реальные замеры формируются при подключении боевого пайплайна. Воспроизведение:</p>
            <p class="mt-2 mono text-[12px] text-slate-800 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 overflow-x-auto no-scrollbar whitespace-nowrap">python backend/benchmark/run_eval.py</p>
          </div>
        </div>
      </div>`;
  }

  /* ---- Вкладка 3 (реальные данные): метрики run_eval.py ----------------------------------- */
  const fmtPct = (v, d = 1) => (typeof v === 'number' ? `${v.toFixed(d)}%` : '—');
  const fmtNum = (v, d = 2) => (typeof v === 'number' ? v.toFixed(d) : '—');

  function renderMetricsReal(rep) {
    const m = rep.metrics || {};
    const cmp = rep.comparison || {};
    const base = cmp.baseline || {};
    const casc = cmp.cascade || {};
    const ds = rep.dataset || {};
    const gpu = rep.gpu || {};
    const onGpu = gpu.device === 'cuda';
    const badge = `Замер на ${onGpu ? 'GPU' : 'CPU'}: ${gpu.label || '—'} (${gpu.compute_type || '—'})`;

    const cards = [
      { short: 'WER', title: 'Голосовые', thr: 18, stage1: 25, val: m.wer_voice_pct, desc: `${ds.voice_16khz_files ?? '—'} записей FLEURS, 16 кГц, казахский + русский` },
      { short: 'WER', title: 'Звонки 8 кГц', thr: 28, val: m.wer_telephony_8khz_pct, desc: `${ds.telephony_8khz_files ?? '—'} записей, ресэмплинг 8 кГц и полоса 300–3400 Гц` },
      { short: 'DER', title: 'Диаризация', thr: 15, val: null, na: true, desc: 'Этап 2 ТЗ §4.3 · оценка на стерео/моно звонках заказчика' },
      { short: 'Галлюцинации', title: 'Шум / Гудки', thr: 1, val: m.hallucination_rate_cascade_pct, desc: `${casc.hallucinated_files ?? '—'} из ${casc.no_speech_files ?? '—'} записей без речи (шум -45 dB, гудки 425 Гц)` },
    ];
    const cardHtml = cards.map((c, i) => {
      // Голосовые WER: ≤ 18% — цель Этапа 2; ≤ 25% — порог приёмки Этапа 1 (zero-shot, до дообучения)
      let st;
      if (c.na || typeof c.val !== 'number') st = 'na';
      else if (c.stage1 !== undefined) st = c.val <= c.thr ? 'pass2' : c.val <= c.stage1 ? 'stage1' : 'fail';
      else st = c.val < c.thr ? 'pass' : 'fail';
      const looks = {
        pass: { accent: 'bg-emerald-500', pill: 'bg-emerald-50 border-emerald-200 text-emerald-700', dot: 'bg-emerald-500', text: 'Выполнено', bar: '#10B981', ic: 'check' },
        pass2: { accent: 'bg-emerald-500', pill: 'bg-emerald-50 border-emerald-200 text-emerald-700', dot: 'bg-emerald-500', text: 'Выполнено (Этап 2)', bar: '#10B981', ic: 'check' },
        stage1: { accent: 'bg-blue-500', pill: 'bg-blue-50 border-blue-200 text-blue-700', dot: 'bg-blue-500', text: `Этап 1: OK (≤ ${c.stage1}%)`, bar: '#2563EB', ic: 'check' },
        fail: { accent: 'bg-red-500', pill: 'bg-red-50 border-red-200 text-red-700', dot: 'bg-red-500', text: 'Не выполнено', bar: '#EF4444', ic: 'x' },
        na: { accent: 'bg-slate-300', pill: 'bg-slate-50 border-slate-200 text-slate-500', dot: 'bg-slate-400', text: 'Не измерялся', bar: '#CBD5E1', ic: 'minus' },
      };
      const look = looks[st];
      const scale = st === 'stage1' || (st === 'fail' && c.stage1 !== undefined) ? c.stage1 : c.thr;
      const fill = st === 'na' ? 0 : Math.min(100, (c.val / scale) * 100);
      const target = c.stage1 !== undefined && st !== 'pass2'
        ? `Порог Этапа 1: <span class="mono font-semibold text-slate-700">≤ ${c.stage1}%</span>`
        : c.stage1 !== undefined
          ? `Цель Этапа 2: <span class="mono font-semibold text-slate-700">≤ ${c.thr}%</span>`
          : `Цель ТЗ: <span class="mono font-semibold text-slate-700">&lt; ${c.thr}%</span>`;
      const desc = st === 'stage1' ? `Zero-shot (до дообучения на 15 ч) · цель Этапа 2: ≤ ${c.thr}%` : c.desc;
      return `
        <div class="relative rounded-2xl border border-slate-200 bg-white p-5 overflow-hidden" style="animation:fade-up .35s ease both;animation-delay:${i * 60}ms">
          <span class="absolute inset-y-0 left-0 w-1 ${look.accent}" aria-hidden="true"></span>
          <div class="flex items-start justify-between gap-3">
            <span class="text-xs font-bold uppercase tracking-[.1em] text-slate-500">${c.short} · ${c.title}</span>
            <span class="inline-flex items-center gap-1.5 h-6 pl-1.5 pr-2.5 rounded-full border text-[11px] font-bold whitespace-nowrap ${look.pill}">
              <span class="grid place-items-center w-4 h-4 rounded-full ${look.dot} text-white">${icon(look.ic, 'w-2.5 h-2.5')}</span>${look.text}
            </span>
          </div>
          <p class="mt-3 font-display font-extrabold text-4xl tracking-tight text-slate-900">${st === 'na' ? '—' : fmtPct(c.val)}</p>
          <p class="mt-1 text-xs text-slate-500">${target}</p>
          <div class="metric-bar mt-3" aria-hidden="true"><span style="width:${fill}%;background:${look.bar}"></span></div>
          <p class="mt-3 text-xs text-slate-500 leading-relaxed">${desc}</p>
        </div>`;
    }).join('');

    /* --- Baseline vs. Наш каскад --- */
    const rows = [
      { label: 'WER · голос 16 кГц', b: base.wer_voice_pct, c: casc.wer_voice_pct, unit: '%', pp: true },
      { label: 'CER · голос 16 кГц', b: base.cer_voice_pct, c: casc.cer_voice_pct, unit: '%', pp: true },
      { label: 'WER · телефония 8 кГц', b: base.wer_telephony_8khz_pct, c: casc.wer_telephony_8khz_pct, unit: '%', pp: true },
      { label: 'Галлюцинации на записях без речи', b: base.hallucination_rate_pct, c: casc.hallucination_rate_pct, unit: '%', pp: true,
        extra: `${base.hallucinated_files ?? '—'}/${base.no_speech_files ?? '—'} → ${casc.hallucinated_files ?? '—'}/${casc.no_speech_files ?? '—'} файлов` },
      { label: 'p95 latency', b: base.p95_latency_sec, c: casc.p95_latency_sec, unit: ' с', pp: false, sla: { thr: 3.0, text: 'SLA ≤ 3.0 с' } },
    ];
    const rowHtml = rows.map((r) => {
      const max = Math.max(r.b || 0, r.c || 0, r.unit === '%' ? 1 : 0.001);
      const w = (v) => (typeof v === 'number' ? Math.max(1.5, (v / max) * 100) : 0);
      const val = (v) => (r.unit === '%' ? fmtPct(v) : `${fmtNum(v)}${r.unit}`);
      let chip = '';
      if (typeof r.b === 'number' && typeof r.c === 'number') {
        const d = +(r.c - r.b).toFixed(2);
        const unit = r.pp ? ' п.п.' : ' с';
        chip = d < 0 ? `<span class="mono text-[11px] font-semibold px-2 h-6 inline-flex items-center rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">−${Math.abs(d)}${unit}</span>`
          : d > 0 ? `<span class="mono text-[11px] font-semibold px-2 h-6 inline-flex items-center rounded-full bg-amber-50 text-amber-700 border border-amber-200">+${d}${unit}</span>`
          : '<span class="mono text-[11px] font-semibold px-2 h-6 inline-flex items-center rounded-full bg-slate-100 text-slate-600 border border-slate-200">без изменений</span>';
      }
      let sla = '';
      if (r.sla && typeof r.c === 'number') {
        const ok = r.c <= r.sla.thr;
        sla = `<span class="inline-flex items-center gap-1 h-6 px-2 rounded-full border text-[11px] font-bold whitespace-nowrap ${ok ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-red-50 text-red-700 border-red-200'}">${icon(ok ? 'check' : 'x', 'w-3 h-3')}${ok ? 'Выполнено' : 'Не выполнено'} · ${r.sla.text}</span>`;
      }
      return `
        <div class="rounded-xl border border-slate-200 bg-white p-4">
          <div class="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
            <div class="min-w-0"><p class="text-sm font-semibold text-slate-900">${r.label}</p>${r.extra ? `<p class="mt-0.5 mono text-[11px] text-slate-500">${r.extra}</p>` : ''}</div>
            <div class="flex flex-wrap items-center gap-1.5 sm:justify-end">${sla}${chip}</div>
          </div>
          <div class="mt-3 space-y-2">
            <div class="flex items-center gap-3"><span class="w-24 flex-none text-[11px] font-medium text-slate-500">Baseline</span><div class="cmp-bar flex-1"><span style="width:${w(r.b)}%;background:#94A3B8"></span></div><span class="w-16 flex-none text-right mono text-xs text-slate-600">${val(r.b)}</span></div>
            <div class="flex items-center gap-3"><span class="w-24 flex-none text-[11px] font-semibold text-blue-700">Наш каскад</span><div class="cmp-bar flex-1"><span style="width:${w(r.c)}%;background:#2563EB"></span></div><span class="w-16 flex-none text-right mono text-xs font-semibold text-slate-900">${val(r.c)}</span></div>
          </div>
        </div>`;
    }).join('');

    const hb = base.hallucination_rate_pct;
    const hc = casc.hallucination_rate_pct;
    let callout;
    if (typeof hb === 'number' && typeof hc === 'number') {
      const files = `${base.hallucinated_files}/${base.no_speech_files} → ${casc.hallucinated_files}/${casc.no_speech_files} файлов`;
      callout = hb > hc
        ? { tone: 'emerald', title: `Галлюцинации снижены с ${fmtPct(hb)} до ${fmtPct(hc)}`, text: `Каскад Silero VAD отсекает тишину и гудки АТС до запуска Whisper (${files}).` }
        : hb === hc
          ? { tone: 'slate', title: `Галлюцинации: ${fmtPct(hb)} у обоих конвейеров`, text: `На этой выборке baseline не ошибался на записях без речи (${files}); выигрыш каскада здесь не проявился.` }
          : { tone: 'amber', title: `Галлюцинации каскада выше baseline: ${fmtPct(hc)} против ${fmtPct(hb)}`, text: `Результат нужно разобрать по записям (${files}).` };
    }
    const tone = { emerald: 'border-emerald-200 bg-emerald-50/70 text-emerald-800', slate: 'border-slate-200 bg-slate-50 text-slate-700', amber: 'border-amber-200 bg-amber-50 text-amber-800' };

    /* --- по языкам --- */
    const langName = { kk: 'Казахский', ru: 'Русский' };
    const condName = { voice_16khz: '16 кГц', telephony_8khz: '8 кГц' };
    const langRows = Object.entries(rep.by_language || {}).map(([k, v]) => {
      const [lang, ...rest] = k.split('_');
      const cond = rest.join('_');
      return `<tr><td>${langName[lang] || lang} · ${condName[cond] || cond}</td><td class="num">${v.files}</td><td class="num">${fmtPct(v.baseline && v.baseline.wer_pct)}</td><td class="num font-semibold">${fmtPct(v.cascade && v.cascade.wer_pct)}</td><td class="num hidden sm:table-cell">${fmtPct(v.baseline && v.baseline.cer_pct)}</td><td class="num font-semibold hidden sm:table-cell">${fmtPct(v.cascade && v.cascade.cer_pct)}</td></tr>`;
    }).join('');

    const dateStr = rep.generated_at ? new Date(rep.generated_at).toLocaleString('ru-RU', { dateStyle: 'medium', timeStyle: 'short' }) : '';
    const eng = rep.engine || {};
    const hw = [
      ['Видеокарта', gpu.name_detected || gpu.label || '—'],
      ['Пик VRAM', typeof gpu.peak_vram_used_gb === 'number' ? `${fmtNum(gpu.peak_vram_used_gb)} / ${fmtNum(gpu.vram_total_gb, 1)} ГБ (лимит ${gpu.safety_limits ? gpu.safety_limits.max_vram_gb : 7} ГБ)` : '—'],
      ['Пик температуры', typeof gpu.peak_temp_c === 'number' ? `${gpu.peak_temp_c} °C (лимит ${gpu.safety_limits ? gpu.safety_limits.max_temp_c : 83} °C)` : 'не измерялась'],
      ['Движок', `${eng.model || '—'} · ${eng.library || ''}`],
      ['VAD / маска языка', `${eng.vad || '—'} · ${(eng.language_masking || []).join(', ')}`],
      ['Режим', `batch_size=${eng.batch_size ?? 1}, beam_size=${eng.beam_size ?? 5}`],
    ];

    el.pMetrics.innerHTML = `
      <div class="mb-5">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <h3 class="font-display font-bold text-lg text-slate-900">Результаты приёмочных испытаний</h3>
          <span class="inline-flex items-center gap-2 h-8 pl-2 pr-3 rounded-full bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800">
            <span class="grid place-items-center w-5 h-5 rounded-full bg-emerald-500 text-white">${icon('check', 'w-3 h-3')}</span>${escapeHtml(badge)}
          </span>
        </div>
        <p class="mt-2 text-xs text-slate-500 leading-relaxed">Реальный прогон ТЗ §8.1: ${ds.total_files ?? '—'} записей (${ds.speech_files ?? '—'} речи Google FLEURS + ${ds.no_speech_files ?? '—'} без речи), последовательная обработка${dateStr ? ` · ${escapeHtml(dateStr)}` : ''}.</p>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">${cardHtml}</div>

      <div class="mt-8">
        <h4 class="font-display font-bold text-sm text-slate-900 mb-3">Baseline vs. Наш каскад <span class="font-medium text-slate-500">(Silero VAD + маска языков kk/ru)</span></h4>
        ${callout ? `<div class="mb-3 rounded-xl border p-4 ${tone[callout.tone]}"><p class="font-display font-bold text-sm">${callout.title}</p><p class="mt-1 text-xs leading-relaxed opacity-90">${callout.text}</p></div>` : ''}
        <div class="grid gap-3">${rowHtml}</div>
      </div>

      ${langRows ? `
      <div class="mt-8">
        <h4 class="font-display font-bold text-sm text-slate-900 mb-3">По языкам и каналам</h4>
        <div class="rounded-xl border border-slate-200 bg-white overflow-x-auto">
          <table class="data-table"><thead><tr><th>Подвыборка</th><th class="num">Файлов</th><th class="num">WER base</th><th class="num">WER каскад</th><th class="num hidden sm:table-cell">CER base</th><th class="num hidden sm:table-cell">CER каскад</th></tr></thead><tbody>${langRows}</tbody></table>
        </div>
      </div>` : ''}

      <div class="mt-8">
        <h4 class="font-display font-bold text-sm text-slate-900 mb-3">Оборудование и защита GPU</h4>
        <dl class="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
          ${hw.map(([k, v]) => `<div><dt class="text-[11px] font-bold uppercase tracking-[.1em] text-slate-500">${k}</dt><dd class="mt-0.5 text-sm text-slate-800 break-words">${escapeHtml(v)}</dd></div>`).join('')}
        </dl>
      </div>

      ${Array.isArray(rep.limitations) && rep.limitations.length ? `
      <details class="mt-5 rounded-xl border border-slate-200 bg-white">
        <summary class="flex items-center justify-between gap-3 px-4 min-h-[2.75rem] text-sm font-semibold text-slate-700"><span class="inline-flex items-center gap-2">${icon('info', 'w-4 h-4 text-slate-400')}Ограничения методики</span>${icon('chevron', 'w-4 h-4 text-slate-400 sum-chev')}</summary>
        <ul class="px-4 pb-4 space-y-2 text-xs text-slate-600 leading-relaxed list-disc pl-8">${rep.limitations.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>
      </details>` : ''}`;
  }

  function renderMetrics() {
    if (state.report && state.report.simulated === false) renderMetricsReal(state.report);
    else renderMetricsDemo();
  }

  /* ---- Мета-строка и JSON ------------------------------------------------------------------------- */
  function renderMeta() {
    const box = el.resultMeta;
    if (state.status !== 'done' || !state.result) {
      box.classList.add('hidden');
      box.classList.remove('flex');
      box.innerHTML = '';
      return;
    }
    const r = state.result;
    const m = r.meta || {};
    const chip = (ic, html) => `<span class="inline-flex items-center gap-1.5">${icon(ic, 'w-3.5 h-3.5 text-slate-400')}${html}</span>`;
    const parts = [
      r.real ? `<span class="badge bg-emerald-50 text-emerald-700 border-emerald-200" title="${escapeHtml(r.real.gpu || '')}">Реальный прогон</span>` : '',
      chip('link', `<span class="mono text-slate-700">${escapeHtml(r.job_id)}</span>`),
      state.sourceName ? chip('music', `<span class="text-slate-700 truncate max-w-[14rem]">${escapeHtml(state.sourceName)}</span>`) : '',
      typeof m.audio_duration_sec === 'number' ? chip('clock', `${fmtTime(Math.round(m.audio_duration_sec))} аудио`) : '',
      typeof m.processing_time_sec === 'number' ? chip('bolt', `${m.processing_time_sec.toFixed(1)} с${typeof m.rtf === 'number' ? ` · RTF ${m.rtf.toFixed(2)}` : ''}`) : '',
      m.model ? chip('cpu', `${escapeHtml(m.model)}${m.compute_type ? ` · ${escapeHtml(m.compute_type)}` : ''}`) : '',
      r.direction ? chip(r.direction === 'outgoing' ? 'phone-out' : 'phone-in', r.direction === 'outgoing' ? 'Исходящий' : 'Входящий') : '',
      r.vocabulary.length ? chip('tag', `словарь: ${r.vocabulary.length}`) : '',
    ].filter(Boolean);

    const stages = Array.isArray(m.pipeline) && m.pipeline.length
      ? `<div class="w-full flex flex-wrap items-center gap-1.5 pt-1">
          ${m.pipeline.map((s) => `<span title="${escapeHtml(s.name)}" class="inline-flex items-center gap-1.5 h-6 px-2 rounded-md border text-[11px] ${s.skipped ? 'border-slate-200 bg-white text-slate-400' : 'border-slate-200 bg-white text-slate-600'}">${escapeHtml(s.name.replace(/\s*\(.*\)/, ''))}<span class="mono text-slate-400 no-underline">${s.skipped ? 'пропущено' : `${s.duration_ms} мс`}</span></span>`).join('')}
        </div>`
      : '';

    box.innerHTML = parts.join('') + stages;
    box.classList.remove('hidden');
    box.classList.add('flex');
  }

  function highlightJson(obj) {
    const src = JSON.stringify(obj, null, 2).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return src.replace(/("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g, (m) => {
      if (m.startsWith('"')) return /:$/.test(m) ? `<span class="j-key">${m.slice(0, -1)}</span>:` : `<span class="j-str">${m}</span>`;
      if (/^(true|false|null)$/.test(m)) return `<span class="j-lit">${m}</span>`;
      return `<span class="j-num">${m}</span>`;
    });
  }

  function renderJson() {
    const show = state.status === 'done' && state.result;
    el.jsonWrap.classList.toggle('hidden', !show);
    if (!show) return;
    el.jsonPre.innerHTML = highlightJson(state.result);
    paintJsonToggle();
  }

  function paintJsonToggle() {
    el.jsonBody.classList.toggle('hidden', !state.jsonOpen);
    el.jsonToggle.setAttribute('aria-expanded', String(state.jsonOpen));
    el.jsonChev.style.transform = state.jsonOpen ? 'rotate(180deg)' : '';
  }

  el.jsonToggle.addEventListener('click', () => { state.jsonOpen = !state.jsonOpen; paintJsonToggle(); });
  el.jsonCopy.addEventListener('click', async () => {
    if (!state.result) return;
    const text = JSON.stringify(state.result, null, 2);
    try {
      await navigator.clipboard.writeText(text);
    } catch (_) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;opacity:0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch (__) { /* нет доступа к буферу */ }
      ta.remove();
    }
    el.jsonCopyLabel.textContent = 'Скопировано';
    setTimeout(() => { el.jsonCopyLabel.textContent = 'Копировать'; }, 1600);
  });

  /* ---- Общий рендер и делегирование действий в плейсхолдерах --------------------------------------------- */
  function renderAll() {
    renderTranscript();
    renderCrm();
    renderMeta();
    renderJson();
  }

  document.addEventListener('click', (e) => {
    const btn = e.target.closest && e.target.closest('[data-action]');
    if (!btn) return;
    if (btn.dataset.action === 'retry') run();
    if (btn.dataset.action === 'use-preset-source') {
      state.source = 'preset';
      refreshSourceUI();
      updatePlayer();
      refreshPresetOptions();
      updateRunHint();
      run({ tab: 'crm' });
    }
    if (btn.dataset.action === 'goto-offline') {
      const radio = $('input[name="mode"][value="offline"]');
      radio.checked = true;
      setMode('offline');
      run();
    }
  });

  /* ======================================================================
     7. ИНИЦИАЛИЗАЦИЯ
     ====================================================================== */
  const savedUrl = safeStorage('get', 'umai.liveUrl');
  if (savedUrl) el.liveUrl.value = savedUrl;

  renderMetrics();
  renderAll();
  setTab('transcript');
  setMode('offline');
  paintFile();
  loadRealData(); // подхватывает data/*.json, assets/audio/*.wav; без них остаются демо-пресеты
})();
