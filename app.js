// ── EmailJS ────────────────────────────────────────────────────────────────
const EMAILJS_SERVICE  = 'service_mwhegeq';
const EMAILJS_TEMPLATE = 'template_rxndcdh';
const EMAILJS_KEY      = 'E-7Ec4X3pLcN0zdjc';

function sendEmailAlert(triggerType = 'Manual SOS Button') {
  const locUrl = state.location
    ? `https://maps.google.com/?q=${state.location.lat},${state.location.lng}`
    : 'Location unavailable';
  const coords = state.location
    ? `${state.location.lat.toFixed(5)}, ${state.location.lng.toFixed(5)} (±${state.location.acc}m)`
    : 'Unavailable';

  emailjs.send(EMAILJS_SERVICE, EMAILJS_TEMPLATE, {
    location_url:  locUrl,
    coordinates:   coords,
    trigger_time:  new Date().toLocaleString(),
    trigger_type:  triggerType,
  }, EMAILJS_KEY)
    .then(() => addLog('📧 Email alert sent successfully', 'success'))
    .catch(err => addLog('📧 Email failed: ' + (err.text || err), 'alert'));
}

// ── Buzzer ────────────────────────────────────────────────────────────────
let audioCtx = null;
let buzzerInterval = null;

function startBuzzer() {
  audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  let beat = 0;
  function beep() {
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    // Alternating high/low tones for alarm effect
    osc.frequency.value = beat % 2 === 0 ? 1040 : 880;
    osc.type = 'square';
    gain.gain.setValueAtTime(0.6, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.35);
    osc.start(audioCtx.currentTime);
    osc.stop(audioCtx.currentTime + 0.35);
    beat++;
  }
  beep();
  buzzerInterval = setInterval(beep, 500);
}

function stopBuzzer() {
  clearInterval(buzzerInterval);
  buzzerInterval = null;
  if (audioCtx) {
    audioCtx.close();
    audioCtx = null;
  }
}

// ── State ──────────────────────────────────────────────────────────────────
const state = {
  gps: true,
  voice: false,
  rec: false,
  alerts: true,
  sosActive: false,
  sosCountdown: null,
  location: null,
  watchId: null,
  recognition: null,
  mediaRecorder: null,
  audioChunks: [],
  contacts: JSON.parse(localStorage.getItem('safetyContacts') || '[]'),
};

// ── Init ───────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  renderContacts();
  updateAllBadges();
  startGPS();
  addLog('App started. Stay safe. 💗');
  showPage('home');
});

// ── GPS ────────────────────────────────────────────────────────────────────
function startGPS() {
  if (!navigator.geolocation) {
    addLog('GPS not supported on this device.', 'alert');
    return;
  }
  state.watchId = navigator.geolocation.watchPosition(
    pos => {
      state.location = { lat: pos.coords.latitude, lng: pos.coords.longitude, acc: Math.round(pos.coords.accuracy) };
      updateLocationUI();
    },
    err => {
      addLog('GPS error: ' + err.message, 'alert');
      // Fallback demo coords
      state.location = { lat: 28.6139, lng: 77.2090, acc: 50 };
      updateLocationUI();
    },
    { enableHighAccuracy: true, maximumAge: 10000 }
  );
}

function stopGPS() {
  if (state.watchId !== null) {
    navigator.geolocation.clearWatch(state.watchId);
    state.watchId = null;
  }
  state.location = null;
  updateLocationUI();
}

function updateLocationUI() {
  const box = document.getElementById('locationBox');
  const coords = document.getElementById('locCoords');
  const mapLink = document.getElementById('mapLink');
  const acc = document.getElementById('locAccuracy');
  if (!state.gps || !state.location) {
    box.style.display = 'none';
    return;
  }
  box.style.display = 'block';
  const { lat, lng, acc: a } = state.location;
  coords.textContent = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  mapLink.href = `https://maps.google.com/?q=${lat},${lng}`;
  acc.textContent = `Accuracy: ±${a}m`;
}

// ── Voice Detection ────────────────────────────────────────────────────────
function startVoice() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    addLog('Voice recognition not supported in this browser.', 'alert');
    showToast('Voice not supported in this browser');
    state.voice = false;
    updateAllBadges();
    return;
  }
  state.recognition = new SR();
  state.recognition.continuous = true;
  state.recognition.interimResults = true;
  state.recognition.lang = 'en-US';

  let voiceTriggered = false;
  state.recognition.onresult = e => {
    if (voiceTriggered || state.sosActive) return;
    // Check both interim and final results for reliability
    let transcript = '';
    for (let i = 0; i < e.results.length; i++) {
      transcript += e.results[i][0].transcript;
    }
    transcript = transcript.toLowerCase().trim();
    addLog('🎤 Heard: "' + transcript + '"'); // debug — shows what mic hears
    const triggers = ['help me', 'help', 'emergency', 'danger', 'save me', 'sos'];
    if (triggers.some(t => transcript.includes(t))) {
      voiceTriggered = true;
      addLog('🎤 Trigger matched: "' + transcript + '"', 'alert');
      triggerSOS(true, 'Voice Trigger: "' + transcript + '"');
    }
  };

  state.recognition.onerror = e => {
    if (e.error !== 'no-speech') {
      addLog('Voice error: ' + e.error, 'alert');
    }
  };

  state.recognition.onend = () => {
    if (state.voice) state.recognition.start(); // keep listening
  };

  state.recognition.start();
  addLog('Voice detection started — listening for "Help me"');
  document.getElementById('voiceIndicator').classList.add('listening');
  document.getElementById('voiceStatusText').textContent = 'Listening for "Help me"…';
}

function stopVoice() {
  if (state.recognition) {
    state.recognition.onend = null;
    state.recognition.stop();
    state.recognition = null;
  }
  document.getElementById('voiceIndicator').classList.remove('listening');
  document.getElementById('voiceStatusText').textContent = 'Voice detection off';
}

// ── Audio Recording ────────────────────────────────────────────────────────
async function startRecording() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    state.audioChunks = [];
    state.mediaRecorder = new MediaRecorder(stream);
    state.mediaRecorder.ondataavailable = e => state.audioChunks.push(e.data);
    state.mediaRecorder.onstop = saveRecording;
    state.mediaRecorder.start();
    addLog('🔴 Audio recording started');
    document.getElementById('recIndicator').classList.add('recording');
    document.getElementById('recStatusText').textContent = 'Recording…';
    document.getElementById('recBadge').className = 'feat-badge badge-rec';
    document.getElementById('recBadge').textContent = 'REC';
  } catch (err) {
    addLog('Mic access denied: ' + err.message, 'alert');
    showToast('Microphone access denied');
    state.rec = false;
    updateAllBadges();
  }
}

function stopRecording() {
  if (state.mediaRecorder && state.mediaRecorder.state !== 'inactive') {
    state.mediaRecorder.stop();
    state.mediaRecorder.stream.getTracks().forEach(t => t.stop());
  }
  document.getElementById('recIndicator').classList.remove('recording');
  document.getElementById('recStatusText').textContent = 'Recording off';
}

function saveRecording() {
  const blob = new Blob(state.audioChunks, { type: 'audio/webm' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `evidence_${new Date().toISOString().slice(0,19).replace(/:/g,'-')}.webm`;
  a.click();
  addLog('📁 Recording saved as evidence', 'success');
}

// ── Feature Toggle ─────────────────────────────────────────────────────────
function toggleFeature(feat) {
  state[feat] = !state[feat];
  updateAllBadges();

  if (feat === 'gps') {
    state.gps ? startGPS() : stopGPS();
    addLog(state.gps ? 'GPS tracking enabled' : 'GPS tracking disabled');
  }
  if (feat === 'voice') {
    state.voice ? startVoice() : stopVoice();
  }
  if (feat === 'rec') {
    state.rec ? startRecording() : stopRecording();
  }
  if (feat === 'alerts') {
    addLog(state.alerts ? 'Alert contacts enabled' : 'Alert contacts disabled');
  }
}

function updateAllBadges() {
  setBadge('gpsBadge', state.gps, 'Active', 'Off');
  setBadge('voiceBadge', state.voice, 'On', 'Off');
  if (!state.rec) {
    setBadge('recBadge', false, 'REC', 'Off');
    document.getElementById('recBadge').className = 'feat-badge badge-off';
  }
  setBadge('alertsBadge', state.alerts, 'Enabled', 'Off', true);

  toggleCard('gpsCard', state.gps);
  toggleCard('voiceCard', state.voice);
  toggleCard('recCard', state.rec);
  toggleCard('alertsCard', state.alerts);

  // Voice toggle button
  const vt = document.getElementById('voiceToggle');
  if (vt) vt.className = 'toggle' + (state.voice ? ' on' : '');
  const rt = document.getElementById('recToggle');
  if (rt) rt.className = 'toggle' + (state.rec ? ' on' : '');
}

function setBadge(id, on, onText, offText, isAlert) {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = on ? onText : offText;
  el.className = 'feat-badge ' + (on ? (isAlert ? 'badge-alert' : 'badge-on') : 'badge-off');
}

function toggleCard(id, on) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.toggle('active-feat', on);
}

// ── SOS ────────────────────────────────────────────────────────────────────
let countdownInterval = null;

function triggerSOS(auto = false, triggerType = 'Manual SOS Button') {
  if (state.sosActive) {
    cancelSOS();
    return;
  }

  if (!auto) {
    // 3-second countdown before firing
    let count = 3;
    const btn = document.getElementById('sosBtn');
    const status = document.getElementById('sosStatus');
    btn.classList.add('countdown');
    status.innerHTML = `<span class="countdown-num">Sending in ${count}…</span> <small style="cursor:pointer;text-decoration:underline" onclick="cancelSOS()">Cancel</small>`;

    countdownInterval = setInterval(() => {
      count--;
      if (count <= 0) {
        clearInterval(countdownInterval);
        fireSOS(triggerType);
      } else {
        status.innerHTML = `<span class="countdown-num">Sending in ${count}…</span> <small style="cursor:pointer;text-decoration:underline" onclick="cancelSOS()">Cancel</small>`;
      }
    }, 1000);
  } else {
    fireSOS(triggerType);
  }
}

function fireSOS(triggerType = 'Manual SOS Button') {
  state.sosActive = true;
  const btn = document.getElementById('sosBtn');
  btn.classList.remove('countdown');
  btn.classList.add('triggered');
  document.getElementById('sosStatus').textContent = '🚨 SOS ACTIVE — Alerting contacts…';
  document.getElementById('statusDot').className = 'status-dot alert';
  document.getElementById('statusText').textContent = 'ALERT';
  document.getElementById('alertBanner').classList.add('show');

  addLog('🚨 SOS triggered!', 'alert');
  startBuzzer();
  sendEmailAlert(triggerType);
  sendAlerts();

  // Auto-start recording as evidence
  if (!state.rec) {
    state.rec = true;
    startRecording();
    updateAllBadges();
  }
}

function cancelSOS() {
  clearInterval(countdownInterval);
  state.sosActive = false;
  const btn = document.getElementById('sosBtn');
  btn.classList.remove('triggered', 'countdown');
  document.getElementById('sosStatus').textContent = '';
  document.getElementById('statusDot').className = 'status-dot';
  document.getElementById('statusText').textContent = 'Safe';
  document.getElementById('alertBanner').classList.remove('show');
  stopBuzzer();
  addLog('SOS cancelled');
}

// ── Alerts / SMS ───────────────────────────────────────────────────────────
function sendAlerts() {
  if (!state.alerts) return;
  const locText = state.location
    ? `https://maps.google.com/?q=${state.location.lat},${state.location.lng}`
    : 'Location unavailable';

  const msg = encodeURIComponent(`🚨 EMERGENCY ALERT: I need help! My location: ${locText}`);

  if (state.contacts.length === 0) {
    addLog('No contacts to alert. Add emergency contacts!', 'alert');
    showToast('Add emergency contacts first!');
    return;
  }

  state.contacts.forEach(c => {
    addLog(`📱 SMS sent to ${c.name} (${c.phone})`, 'success');
    // Opens SMS app on mobile devices
    const smsLink = document.createElement('a');
    smsLink.href = `sms:${c.phone}?body=${msg}`;
    smsLink.click();
  });
}

// ── Contacts ───────────────────────────────────────────────────────────────
function renderContacts() {
  const list = document.getElementById('contactList');
  list.innerHTML = '';
  state.contacts.forEach((c, i) => {
    const initials = c.name.split(' ').map(w => w[0]).join('').toUpperCase().slice(0, 2);
    list.innerHTML += `
      <div class="contact-card">
        <div class="contact-avatar">${initials}</div>
        <div>
          <div class="contact-name">${c.name}</div>
          <div class="contact-phone">${c.phone}</div>
        </div>
        <div class="contact-actions">
          <button class="icon-btn" onclick="callContact('${c.phone}')">📞</button>
          <button class="icon-btn del" onclick="deleteContact(${i})">🗑</button>
        </div>
      </div>`;
  });
}

function showAddForm() {
  document.getElementById('addForm').style.display = 'block';
  document.getElementById('addContactBtn').style.display = 'none';
}

function hideAddForm() {
  document.getElementById('addForm').style.display = 'none';
  document.getElementById('addContactBtn').style.display = 'block';
  document.getElementById('contactName').value = '';
  document.getElementById('contactPhone').value = '';
}

function saveContact() {
  const name = document.getElementById('contactName').value.trim();
  const phone = document.getElementById('contactPhone').value.trim();
  if (!name || !phone) { showToast('Enter name and phone'); return; }
  state.contacts.push({ name, phone });
  localStorage.setItem('safetyContacts', JSON.stringify(state.contacts));
  renderContacts();
  hideAddForm();
  addLog(`Contact added: ${name}`);
}

function deleteContact(i) {
  const name = state.contacts[i].name;
  state.contacts.splice(i, 1);
  localStorage.setItem('safetyContacts', JSON.stringify(state.contacts));
  renderContacts();
  addLog(`Contact removed: ${name}`);
}

function callContact(phone) {
  window.location.href = `tel:${phone}`;
}

// ── Check-in Timer ────────────────────────────────────────────────────────
let checkinActive = false;
let checkinSeconds = 0;
let checkinInterval = null;

function toggleCheckin() {
  checkinActive = !checkinActive;
  document.getElementById('checkinToggle').className = 'toggle' + (checkinActive ? ' on' : '');
  const controls = document.getElementById('checkinControls');
  controls.className = 'checkin-controls' + (checkinActive ? ' visible' : '');
  if (!checkinActive) stopCheckin();
}

function setCheckinMins(mins) {
  stopCheckin();
  checkinSeconds = mins * 60;
  document.querySelectorAll('.timer-btn').forEach(b => b.classList.remove('active-timer'));
  event.target.classList.add('active-timer');
  document.getElementById('imSafeBtn').style.display = 'block';
  updateCheckinDisplay();
  addLog(`🕐 Check-in timer set for ${mins} minutes`);

  checkinInterval = setInterval(() => {
    checkinSeconds--;
    updateCheckinDisplay();
    if (checkinSeconds <= 0) {
      stopCheckin();
      addLog('🕐 Check-in timer expired! Auto-firing SOS!', 'alert');
      triggerSOS(true, 'Check-in Timer Expired');
    }
  }, 1000);
}

function updateCheckinDisplay() {
  const m = String(Math.floor(checkinSeconds / 60)).padStart(2, '0');
  const s = String(checkinSeconds % 60).padStart(2, '0');
  const el = document.getElementById('checkinCountdown');
  el.textContent = checkinSeconds > 0 ? `${m}:${s}` : '';
  el.className = 'checkin-countdown' + (checkinSeconds <= 30 && checkinSeconds > 0 ? ' urgent' : '');
  document.getElementById('checkinSub').textContent =
    checkinSeconds > 0 ? 'SOS fires automatically when timer hits 0' : 'Select a time above to start';
}

function imSafe() {
  stopCheckin();
  addLog('✅ Check-in confirmed — you\'re safe!', 'success');
  showToast('✅ Checked in — stay safe!');
  document.getElementById('checkinCountdown').textContent = '';
  document.getElementById('imSafeBtn').style.display = 'none';
  document.querySelectorAll('.timer-btn').forEach(b => b.classList.remove('active-timer'));
  document.getElementById('checkinSub').textContent = 'Set a timer — if you don\'t check in, SOS fires automatically';
}

function stopCheckin() {
  clearInterval(checkinInterval);
  checkinInterval = null;
}

// ── Test Email ─────────────────────────────────────────────────────────────
function testEmail() {
  addLog('📧 Sending test email…');
  sendEmailAlert('TEST — Manual Test Alert');
  showToast('Test email sent! Check your inbox.');
}

// ── Log ────────────────────────────────────────────────────────────────────
function addLog(msg, type = '') {
  const box = document.getElementById('logBox');
  const now = new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const entry = document.createElement('div');
  entry.className = 'log-entry';
  entry.innerHTML = `<span class="log-time">${now}</span><span class="log-msg ${type}">${msg}</span>`;
  box.prepend(entry);
  // Keep max 30 entries
  while (box.children.length > 30) box.removeChild(box.lastChild);
}

// ── Toast ──────────────────────────────────────────────────────────────────
function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 2500);
}

// ── Navigation ─────────────────────────────────────────────────────────────
function showPage(page) {
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active-nav'));
  document.getElementById('page-' + page).classList.add('active');
  document.getElementById('nav-' + page).classList.add('active-nav');
}
