if (!requireAuth()) throw new Error();
document.getElementById('navbar-placeholder').innerHTML = buildNavbar('FinBot');
loadNotifCount();

let sessionId = localStorage.getItem('Artha Sarvyan_chat_session') || `session_${Date.now()}`;
localStorage.setItem('Artha Sarvyan_chat_session', sessionId);
let isTyping = false;
let ttsEnabled = localStorage.getItem('Artha Sarvyan_tts') !== 'false';
let currentFile = null;
let recognition = null;
let isListening = false;

const messagesEl = document.getElementById('chat-messages');
const inputEl    = document.getElementById('chat-input');
const micBtn     = document.getElementById('mic-btn');
const ttsToggle  = document.getElementById('tts-toggle');
const voiceStatus = document.getElementById('voice-status');

// ── Plan indicator + voice output restriction ──
const showPlanBadge = async () => {
  try {
    const plan = await api('GET', '/plan/current');
    const el = document.getElementById('plan-indicator');
    if (el) {
      el.textContent = plan.label + ' Plan';
      el.className = `badge ${plan.plan === 'pro' ? 'badge-green' : plan.plan === 'plus' ? 'badge-blue' : plan.plan === 'starter' ? 'badge-yellow' : 'badge-gray'} plan-badge`;
    }

    // Voice OUTPUT only for Plus and Pro
    if (plan.plan !== 'plus' && plan.plan !== 'pro') {
      ttsEnabled = false;
      localStorage.setItem('Artha Sarvyan_tts', 'false');
      ttsToggle.style.display = 'none'; // hide the TTS button entirely
    }

    // Show file upload limit info for starter
    if (plan.plan === 'starter') {
      const fileLabel = document.querySelector('label[for="file-input"], label .icon-btn');
      if (fileLabel) fileLabel.title = 'Upload file (2/day on Starter plan)';
    }
  } catch(e) {}
};
showPlanBadge();

// ── TTS toggle ──
const updateTTSButton = () => {
  ttsToggle.style.opacity = ttsEnabled ? '1' : '0.4';
  ttsToggle.title = ttsEnabled ? 'Voice responses ON (click to disable)' : 'Voice responses OFF (click to enable)';
};
updateTTSButton();

const toggleTTS = () => {
  ttsEnabled = !ttsEnabled;
  localStorage.setItem('Artha Sarvyan_tts', ttsEnabled);
  updateTTSButton();
  showToast(ttsEnabled ? '🔊 Voice responses enabled' : '🔇 Voice responses disabled');
};

// ── Text-to-Speech ──
const speak = (text) => {
  if (!ttsEnabled || !window.speechSynthesis) return;
  window.speechSynthesis.cancel();
  const clean = text.replace(/[*_#`]/g, '').replace(/₹/g, 'rupees ').slice(0, 500);
  const utt = new SpeechSynthesisUtterance(clean);
  utt.lang = 'en-IN';
  utt.rate = 1.0;
  utt.pitch = 1.0;
  const voices = window.speechSynthesis.getVoices();
  const indVoice = voices.find(v => v.lang.includes('en-IN') || v.name.includes('India'));
  if (indVoice) utt.voice = indVoice;
  ttsToggle.classList.add('speaking');
  utt.onend = () => ttsToggle.classList.remove('speaking');
  window.speechSynthesis.speak(utt);
};

// ── Voice Input (Speech-to-Text) ──
const initRecognition = () => {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) return null;
  const r = new SpeechRecognition();
  r.lang = 'en-IN';
  r.continuous = false;
  r.interimResults = true;
  r.onstart = () => { isListening = true; micBtn.classList.add('active'); voiceStatus.textContent = '🎤 Listening... speak now'; };
  r.onresult = (e) => {
    const transcript = Array.from(e.results).map(r => r[0].transcript).join('');
    inputEl.value = transcript;
    if (e.results[e.results.length - 1].isFinal) voiceStatus.textContent = '✅ Got it! Press Send or keep speaking.';
  };
  r.onerror = (e) => { voiceStatus.textContent = e.error === 'not-allowed' ? '❌ Microphone permission denied' : '❌ Voice error: ' + e.error; stopListening(); };
  r.onend = () => stopListening();
  return r;
};

const stopListening = () => {
  isListening = false;
  micBtn.classList.remove('active');
  setTimeout(() => { voiceStatus.textContent = ''; }, 2000);
};

const toggleVoiceInput = () => {
  if (!recognition) recognition = initRecognition();
  if (!recognition) { showToast('Voice input not supported in this browser. Use Chrome.', 'error'); return; }
  if (isListening) { recognition.stop(); stopListening(); }
  else { try { recognition.start(); } catch(e) { recognition = initRecognition(); recognition?.start(); } }
};

// ── File Upload ──
const handleFileUpload = async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) { showToast('File too large. Max 5MB.', 'error'); return; }

  const reader = new FileReader();
  reader.onload = (e) => {
    const content = e.target.result;
    currentFile = { name: file.name, type: file.type, content: typeof content === 'string' ? content : btoa(String.fromCharCode(...new Uint8Array(content))) };
    document.getElementById('file-preview').style.display = 'flex';
    document.getElementById('file-name-display').textContent = file.name;
    inputEl.placeholder = 'Ask something about this file, or just press Send to analyze it...';
  };

  // Read as text for text files, base64 for others
  if (file.type.includes('text') || file.name.endsWith('.csv') || file.name.endsWith('.txt')) {
    reader.readAsText(file);
  } else {
    reader.readAsText(file); // Try text for PDFs too (basic extraction)
  }
};

const removeFile = () => {
  currentFile = null;
  document.getElementById('file-preview').style.display = 'none';
  document.getElementById('file-input').value = '';
  inputEl.placeholder = 'Ask FinBot anything about your finances...';
};

// ── Message rendering ──
const appendMessage = (role, text, time) => {
  const div = document.createElement('div');
  div.style.cssText = `display:flex;justify-content:${role === 'user' ? 'flex-end' : 'flex-start'};margin-bottom:1rem;align-items:flex-end;gap:0.5rem`;
  const timeStr = time ? `<div style="font-size:0.72rem;color:var(--gray-400);margin-top:0.4rem;text-align:${role === 'user' ? 'right' : 'left'};font-weight:500">${new Date(time).toLocaleTimeString('en-IN', {hour:'2-digit',minute:'2-digit'})}</div>` : '';

  // Detect file badge in user messages
  let displayText = text;
  let fileBadge = '';
  if (role === 'user' && text.startsWith('📎')) {
    const lines = text.split('\n');
    fileBadge = `<div class="msg-file-badge">📎 ${lines[0].replace('📎 ', '')}</div>`;
    displayText = lines.slice(1).join('\n') || '';
  }

  // Format bot responses (basic markdown)
  if (role === 'assistant') {
    displayText = displayText
      .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.*?)\*/g, '<em>$1</em>')
      .replace(/`(.*?)`/g, '<code style="background:var(--gray-100);color:var(--navy);padding:0.15rem 0.4rem;border-radius:4px;font-size:0.82em;font-family:monospace">$1</code>')
      .replace(/\n/g, '<br>');
  }

  const botBubbleStyle = `
    padding:1.5rem 1.75rem;
    border-radius:20px 20px 20px 8px;
    font-size:0.95rem;
    line-height:1.7;
    box-shadow:0 8px 32px rgba(11, 31, 58, 0.1);
    backdrop-filter:blur(10px);
  `.replace(/\s+/g,' ').trim();

  const userBubbleStyle = `
    padding:1.5rem 1.75rem;
    border-radius:20px 20px 8px 20px;
    font-size:0.95rem;
    line-height:1.7;
    box-shadow:0 8px 32px rgba(11, 31, 58, 0.2);
  `.replace(/\s+/g,' ').trim();

  div.innerHTML = `<div style="max-width:78%">
    ${fileBadge}
    ${displayText ? `<div class="message-bubble ${role === 'user' ? 'user-bubble' : 'bot-bubble'}" style="${role === 'user' ? userBubbleStyle : botBubbleStyle}">${displayText}</div>` : ''}
    ${timeStr}
  </div>`;
  messagesEl.appendChild(div);
  messagesEl.scrollTop = messagesEl.scrollHeight;
};

const showTyping = () => {
  const div = document.createElement('div');
  div.id = 'typing-indicator';
  div.style.cssText = 'display:flex;justify-content:flex-start;margin-bottom:1rem';
  div.innerHTML = `<div style="padding:0.85rem 1.25rem;border-radius:16px 16px 16px 4px;background:var(--white);border:1px solid var(--gray-200);display:flex;align-items:center;gap:0.75rem;box-shadow:var(--shadow-sm)"><span class="spinner"></span><span style="font-size:0.82rem;color:var(--gray-600);font-weight:500">FinBot is thinking...</span></div>`;
  messagesEl.appendChild(div);
  messagesEl.scrollTop = messagesEl.scrollHeight;
};
const hideTyping = () => document.getElementById('typing-indicator')?.remove();

// ── Send message ──
const sendMessage = async (text) => {
  const msg = text || inputEl.value.trim();
  if ((!msg && !currentFile) || isTyping) return;
  inputEl.value = '';
  isTyping = true;
  window.speechSynthesis?.cancel();

  const fileToSend = currentFile;
  removeFile();

  // Show user message
  if (fileToSend) appendMessage('user', `📎 ${fileToSend.name}${msg ? '\n' + msg : ''}`);
  else appendMessage('user', msg);

  showTyping();

  try {
    const payload = { message: msg || '', session_id: sessionId };
    if (fileToSend) {
      payload.file_content = fileToSend.content;
      payload.file_name = fileToSend.name;
      payload.file_type = fileToSend.type;
    }

    const data = await api('POST', '/chatbot/message', payload);
    hideTyping();
    appendMessage('assistant', data.reply);
    speak(data.reply);
    sessionId = data.session_id;
    localStorage.setItem('Artha Sarvyan_chat_session', sessionId);
    updateSessionList();
  } catch (e) {
    hideTyping();
    const errMsg = e.message.includes('File upload') ? `🔒 ${e.message}` : `Sorry, I ran into an error: ${e.message}`;
    appendMessage('assistant', errMsg);
  }
  isTyping = false;
};

// ── Session management ──
const loadCurrentSession = async () => {
  try {
    const rows = await api('GET', `/chatbot/history?session_id=${sessionId}`);
    messagesEl.innerHTML = '';
    if (rows.length) {
      rows.forEach(r => appendMessage(r.role, r.message, r.created_at));
    } else {
      appendMessage('assistant', `Hi! I'm FinBot, your personal AI financial advisor. 🤖\n\nI have real-time access to your transactions, investments, expenses, and goals.\n\n**What I can do:**\n- Answer financial questions with your real data\n- Analyze uploaded files (bank statements, receipts, documents)\n- Listen to your voice — click 🎤 to speak\n- Speak back to you — click 🔊 to toggle voice responses\n\nAsk me anything!`);
    }
  } catch (e) {
    appendMessage('assistant', `Hi! I'm FinBot. How can I help you today?`);
  }
};

const updateSessionList = async () => {
  try {
    const rows = await api('GET', '/chatbot/history');
    const sessions = {};
    rows.forEach(r => {
      if (!sessions[r.session_id]) sessions[r.session_id] = { id: r.session_id, first_msg: r.message, time: r.created_at, count: 0 };
      sessions[r.session_id].count++;
    });
    const list = document.getElementById('session-list');
    if (!list) return;
    const sorted = Object.values(sessions).sort((a, b) => new Date(b.time) - new Date(a.time));
    list.innerHTML = sorted.map(s => `
      <div onclick="switchSession('${s.id}')" style="padding:0.75rem;border-radius:8px;cursor:pointer;border:1px solid ${s.id === sessionId ? 'var(--primary)' : 'var(--border)'};background:${s.id === sessionId ? 'rgba(99,102,241,0.1)' : 'transparent'};margin-bottom:0.5rem;transition:all 0.2s">
        <div style="font-size:0.82rem;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${(s.first_msg || 'Chat session').replace('📎 ', '📎 ').slice(0, 40)}...</div>
        <div style="font-size:0.75rem;color:var(--muted);margin-top:0.2rem">${new Date(s.time).toLocaleDateString('en-IN')} · ${s.count} messages</div>
      </div>`).join('');
  } catch (e) {}
};

const switchSession = async (sid) => {
  sessionId = sid;
  localStorage.setItem('Artha Sarvyan_chat_session', sid);
  await loadCurrentSession();
  updateSessionList();
};

const newChat = () => {
  sessionId = `session_${Date.now()}`;
  localStorage.setItem('Artha Sarvyan_chat_session', sessionId);
  messagesEl.innerHTML = '';
  appendMessage('assistant', `New conversation started! What would you like to know?`);
  updateSessionList();
};

// Load voices for TTS
window.speechSynthesis?.getVoices();
window.speechSynthesis?.addEventListener('voiceschanged', () => window.speechSynthesis.getVoices());

loadCurrentSession();
updateSessionList();
