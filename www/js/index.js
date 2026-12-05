/* global cordova, Camera, Connection, device, sqlitePlugin, L */
'use strict';

const App = (() => {
  const state = {
    initialized: false,
    db: null,
    usingSQLite: false,
    incidents: [],
    remoteIncidents: [],
    photo: '',
    latitude: null,
    longitude: null,
    toastTimer: null,
    map: null,
    mapMarkers: null,
    mapMarkerById: {},
    authSession: null
  };

  const UFMT_CUIABA = { latitude: -15.61045, longitude: -56.06594, zoom: 16 };

  const $ = (selector) => document.querySelector(selector);
  const $$ = (selector) => Array.from(document.querySelectorAll(selector));

  const categoryIcons = {
    'Iluminação': '◉',
    'Limpeza': '✦',
    'Acessibilidade': '♿',
    'Vazamento': '◌',
    'Mobiliário': '▰',
    'Segurança': '◇',
    'Outro': '!',
  };

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function formatDate(value) {
    if (!value) return 'Data não informada';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return new Intl.DateTimeFormat('pt-BR', {
      day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit'
    }).format(date).replace('.', '');
  }

  function notify(message, isError = false) {
    const toast = $('#toast');
    toast.textContent = message;
    toast.classList.toggle('is-error', isError);
    toast.classList.add('is-visible');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => toast.classList.remove('is-visible'), 3200);
  }

  function deviceName() {
    if (window.device) {
      return [device.manufacturer, device.model].filter(Boolean).join(' ') || device.platform;
    }
    return 'Modo navegador';
  }

  function deviceDescription() {
    if (window.device) {
      return `${device.manufacturer || ''} ${device.model || ''} · ${device.platform || ''} ${device.version || ''}`.trim();
    }
    return `Navegador · ${navigator.platform || 'plataforma web'}`;
  }

  function isOnline() {
    if (navigator.connection && window.Connection) {
      return navigator.connection.type !== Connection.NONE;
    }
    return navigator.onLine !== false;
  }

  function connectionLabel() {
    if (!isOnline()) return 'Sem conexão — registros ficam salvos no aparelho';
    if (navigator.connection && navigator.connection.type) {
      const labels = {
        wifi: 'Wi-Fi', cellular: 'Dados móveis', ethernet: 'Ethernet', unknown: 'conexão disponível'
      };
      const type = navigator.connection.type;
      return `Online por ${labels[type] || type}`;
    }
    return 'Online — conexão disponível';
  }

  function updateConnection() {
    const online = isOnline();
    $('#connectionDot').className = `connection-dot ${online ? 'is-online' : 'is-offline'}`;
    $('#connectionText').textContent = connectionLabel();
    $('#deviceText').textContent = deviceName();
  }

  function sql(statement, params = []) {
    return new Promise((resolve, reject) => {
      state.db.executeSql(statement, params, (result) => resolve(result), (error) => {
        reject(error);
        return false;
      });
    });
  }

  async function initDatabase() {
    if (window.sqlitePlugin) {
      state.db = sqlitePlugin.openDatabase({ name: 'campus_em_dia.db', location: 'default' });
      await sql(`CREATE TABLE IF NOT EXISTS incidents (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        category TEXT NOT NULL,
        description TEXT NOT NULL,
        place TEXT,
        latitude REAL,
        longitude REAL,
        photo TEXT,
        created_at TEXT NOT NULL,
        device_name TEXT,
        sync_status INTEGER DEFAULT 0,
        wants_sync INTEGER DEFAULT 1,
        remote_id TEXT
      )`);
      state.usingSQLite = true;
      return;
    }
    state.usingSQLite = false;
  }

  function browserRecords() {
    try {
      return JSON.parse(localStorage.getItem('campus-incidents') || '[]');
    } catch (_) {
      return [];
    }
  }

  function saveBrowserRecords(records) {
    localStorage.setItem('campus-incidents', JSON.stringify(records));
  }

  async function insertLocal(incident) {
    if (state.usingSQLite) {
      const result = await sql(`INSERT INTO incidents
        (title, category, description, place, latitude, longitude, photo, created_at, device_name, sync_status, wants_sync)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`, [
        incident.title, incident.category, incident.description, incident.place,
        incident.latitude, incident.longitude, incident.photo, incident.created_at,
        incident.device_name, incident.wants_sync ? 1 : 0
      ]);
      return Number(result.insertId);
    }
    const records = browserRecords();
    const id = records.length ? Math.max(...records.map((item) => Number(item.id) || 0)) + 1 : 1;
    records.push({ ...incident, id, sync_status: 0, remote_id: '' });
    saveBrowserRecords(records);
    return id;
  }

  async function listLocal() {
    if (state.usingSQLite) {
      const result = await sql('SELECT * FROM incidents ORDER BY datetime(created_at) DESC, id DESC');
      const records = [];
      for (let i = 0; i < result.rows.length; i += 1) records.push(result.rows.item(i));
      return records;
    }
    return browserRecords().sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  }

  async function markSynced(id, remoteId) {
    if (state.usingSQLite) {
      await sql('UPDATE incidents SET sync_status = 1, remote_id = ? WHERE id = ?', [remoteId, id]);
      return;
    }
    const records = browserRecords().map((item) => Number(item.id) === Number(id)
      ? { ...item, sync_status: 1, remote_id: remoteId }
      : item);
    saveBrowserRecords(records);
  }

  function firestoreConfig() {
    const builtIn = window.CAMPUS_FIREBASE_CONFIG || {};
    return {
      projectId: (localStorage.getItem('firebase-project-id') || builtIn.projectId || '').trim(),
      apiKey: (localStorage.getItem('firebase-api-key') || builtIn.apiKey || '').trim()
    };
  }

  function isUfmtEmail(email) {
    return /^[^\s@]+@(sou|ic)\.ufmt\.br$/i.test(String(email || '').trim());
  }

  function loadAuthSession() {
    try {
      const stored = JSON.parse(localStorage.getItem('firebase-auth-session') || 'null');
      return stored && stored.idToken && stored.refreshToken ? stored : null;
    } catch (_) {
      return null;
    }
  }

  function persistAuthResponse(data, extras = {}) {
    const previous = state.authSession || {};
    state.authSession = {
      idToken: data.idToken || data.id_token || previous.idToken || '',
      refreshToken: data.refreshToken || data.refresh_token || previous.refreshToken || '',
      email: String(data.email || extras.email || previous.email || '').toLowerCase(),
      localId: data.localId || data.user_id || extras.localId || previous.localId || '',
      emailVerified: extras.emailVerified !== undefined ? extras.emailVerified : Boolean(previous.emailVerified),
      expiresAt: (data.expiresIn || data.expires_in)
        ? Date.now() + (Number(data.expiresIn || data.expires_in) * 1000) - 30000
        : (previous.expiresAt || Date.now() + 3570000)
    };
    localStorage.setItem('firebase-auth-session', JSON.stringify(state.authSession));
    return state.authSession;
  }

  function clearAuthSession() {
    state.authSession = null;
    localStorage.removeItem('firebase-auth-session');
  }

  function authErrorMessage(code) {
    const messages = {
      EMAIL_EXISTS: 'Já existe uma conta com este e-mail.',
      EMAIL_NOT_FOUND: 'Conta não encontrada.',
      INVALID_LOGIN_CREDENTIALS: 'E-mail ou senha incorretos.',
      INVALID_PASSWORD: 'E-mail ou senha incorretos.',
      USER_DISABLED: 'Esta conta foi desativada.',
      WEAK_PASSWORD: 'A senha precisa ter pelo menos 6 caracteres.',
      OPERATION_NOT_ALLOWED: 'Ative o provedor E-mail/senha no Firebase Authentication.',
      CONFIGURATION_NOT_FOUND: 'Configure o Firebase Authentication e ative o provedor E-mail/senha.',
      TOO_MANY_ATTEMPTS_TRY_LATER: 'Muitas tentativas. Aguarde alguns minutos e tente novamente.',
      INVALID_EMAIL: 'O endereço de e-mail é inválido.',
      API_KEY_INVALID: 'A Web API Key do Firebase é inválida.'
    };
    return messages[code] || code || 'Não foi possível concluir a autenticação.';
  }

  async function firebaseAuthRequest(action, body) {
    const { apiKey } = firestoreConfig();
    if (!apiKey) throw new Error('Informe a Web API Key nas configurações do Firebase.');
    const response = await fetch(`https://identitytoolkit.googleapis.com/v1/${action}?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const code = data.error && data.error.message ? data.error.message.split(' : ')[0] : `Erro HTTP ${response.status}`;
      throw new Error(authErrorMessage(code));
    }
    return data;
  }

  async function refreshAuthSession() {
    const { apiKey } = firestoreConfig();
    if (!apiKey || !state.authSession || !state.authSession.refreshToken) throw new Error('Sessão indisponível.');
    const body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: state.authSession.refreshToken });
    const response = await fetch(`https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString()
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error('Sua sessão expirou. Entre novamente.');
    return persistAuthResponse(data);
  }

  async function getValidIdToken(requireVerified = true) {
    if (!state.authSession) return null;
    if (requireVerified && !state.authSession.emailVerified) return null;
    if (state.authSession.expiresAt <= Date.now() + 60000) await refreshAuthSession();
    return state.authSession.idToken;
  }

  async function lookupAuthUser() {
    const token = await getValidIdToken(false);
    if (!token) return null;
    const data = await firebaseAuthRequest('accounts:lookup', { idToken: token });
    return data.users && data.users[0] ? data.users[0] : null;
  }

  async function sendVerificationEmail() {
    const token = await getValidIdToken(false);
    if (!token) throw new Error('Entre novamente para enviar a verificação.');
    await firebaseAuthRequest('accounts:sendOobCode', { requestType: 'VERIFY_EMAIL', idToken: token });
  }

  function showAuthError(message = '') {
    const error = $('#authError');
    error.textContent = message;
    error.classList.toggle('is-hidden', !message);
  }

  function setAuthMode(mode) {
    showAuthError();
    const signup = mode === 'signup';
    $('#loginForm').classList.toggle('is-hidden', signup);
    $('#signupForm').classList.toggle('is-hidden', !signup);
    $('#verificationPanel').classList.add('is-hidden');
    $('#authTitle').textContent = signup ? 'Criar conta' : 'Entrar';
    $('#authSubtitle').textContent = signup
      ? 'Cadastre seu e-mail acadêmico para participar da comunidade.'
      : 'Use sua conta acadêmica para acessar as ocorrências da comunidade.';
  }

  function showVerification(email) {
    $('#loginForm').classList.add('is-hidden');
    $('#signupForm').classList.add('is-hidden');
    $('#verificationPanel').classList.remove('is-hidden');
    $('#authTitle').textContent = 'Confirme sua conta';
    $('#authSubtitle').textContent = 'A verificação protege o acesso exclusivo da comunidade UFMT.';
    $('#verificationEmail').textContent = email || (state.authSession && state.authSession.email) || '';
    showAuthError();
  }

  function updateAuthConfigNotice() {
    const config = firestoreConfig();
    const notice = $('#authConfigNotice');
    if (config.projectId && config.apiKey) {
      notice.classList.add('is-hidden');
      return true;
    }
    notice.innerHTML = 'Falta configurar a <strong>Web API Key</strong> do projeto Firebase. Use “Configurar Firebase” abaixo.';
    notice.classList.remove('is-hidden');
    return false;
  }

  function showAuthScreen(mode = 'login') {
    $('#splash').classList.add('is-hidden');
    $('#app').classList.add('is-hidden');
    $('#accountModal').classList.add('is-hidden');
    $('#authScreen').classList.remove('is-hidden');
    updateAuthConfigNotice();
    if (mode === 'verification') showVerification();
    else setAuthMode(mode);
  }

  function enterApp() {
    $('#splash').classList.add('is-hidden');
    $('#authScreen').classList.add('is-hidden');
    $('#app').classList.remove('is-hidden');
    const account = $('#accountButton');
    const authenticated = Boolean(state.authSession && state.authSession.emailVerified);
    account.textContent = authenticated ? '●' : '○';
    account.title = authenticated ? state.authSession.email : 'Entrar na conta acadêmica';
  }

  async function restoreAuthentication() {
    state.authSession = loadAuthSession();
    const config = firestoreConfig();
    if (!config.apiKey) {
      enterApp();
      return;
    }
    if (!state.authSession) {
      showAuthScreen('login');
      return;
    }
    try {
      if (state.authSession.expiresAt <= Date.now() + 60000) await refreshAuthSession();
      const user = await lookupAuthUser();
      if (!user || !isUfmtEmail(user.email)) throw new Error('Use um e-mail @sou.ufmt.br ou @ic.ufmt.br.');
      persistAuthResponse({}, { email: user.email, localId: user.localId, emailVerified: Boolean(user.emailVerified) });
      if (!user.emailVerified) showAuthScreen('verification');
      else enterApp();
    } catch (error) {
      clearAuthSession();
      showAuthScreen('login');
      showAuthError(error.message);
    }
  }

  async function signIn(event) {
    event.preventDefault();
    const email = $('#loginEmail').value.trim().toLowerCase();
    const password = $('#loginPassword').value;
    if (!isUfmtEmail(email)) {
      showAuthError('Use um e-mail @sou.ufmt.br ou @ic.ufmt.br.');
      return;
    }
    const button = $('#loginButton');
    button.disabled = true;
    button.textContent = 'Entrando…';
    showAuthError();
    try {
      const data = await firebaseAuthRequest('accounts:signInWithPassword', {
        email, password, returnSecureToken: true
      });
      persistAuthResponse(data, { email });
      const user = await lookupAuthUser();
      const verified = Boolean(user && user.emailVerified);
      persistAuthResponse({}, { email, localId: user && user.localId, emailVerified: verified });
      if (!verified) showVerification(email);
      else {
        enterApp();
        notify('Login realizado com sucesso.');
        loadRemote();
      }
    } catch (error) {
      clearAuthSession();
      showAuthError(error.message);
    } finally {
      button.disabled = false;
      button.textContent = 'Entrar';
    }
  }

  async function createAccount(event) {
    event.preventDefault();
    const email = $('#signupEmail').value.trim().toLowerCase();
    const password = $('#signupPassword').value;
    const confirmation = $('#signupPasswordConfirm').value;
    if (!isUfmtEmail(email)) {
      showAuthError('O cadastro aceita somente endereços @sou.ufmt.br ou @ic.ufmt.br.');
      return;
    }
    if (password.length < 6) {
      showAuthError('A senha precisa ter pelo menos 6 caracteres.');
      return;
    }
    if (password !== confirmation) {
      showAuthError('As senhas informadas são diferentes.');
      return;
    }
    const button = $('#signupButton');
    button.disabled = true;
    button.textContent = 'Criando conta…';
    showAuthError();
    try {
      const data = await firebaseAuthRequest('accounts:signUp', {
        email, password, returnSecureToken: true
      });
      persistAuthResponse(data, { email, emailVerified: false });
      await sendVerificationEmail();
      showVerification(email);
    } catch (error) {
      showAuthError(error.message);
    } finally {
      button.disabled = false;
      button.textContent = 'Criar conta';
    }
  }

  async function checkEmailVerification() {
    const button = $('#checkVerificationButton');
    button.disabled = true;
    button.textContent = 'Verificando…';
    showAuthError();
    try {
      await refreshAuthSession();
      const user = await lookupAuthUser();
      if (!user || !user.emailVerified) {
        showAuthError('O e-mail ainda não foi verificado. Abra o link recebido e tente novamente.');
        return;
      }
      persistAuthResponse({}, { email: user.email, localId: user.localId, emailVerified: true });
      enterApp();
      notify('E-mail verificado. Bem-vindo ao Campus em Dia!');
      loadRemote();
    } catch (error) {
      showAuthError(error.message);
    } finally {
      button.disabled = false;
      button.textContent = 'Já verifiquei meu e-mail';
    }
  }

  async function resendEmailVerification() {
    const button = $('#resendVerificationButton');
    button.disabled = true;
    try {
      await sendVerificationEmail();
      notify('Mensagem de verificação reenviada.');
    } catch (error) {
      showAuthError(error.message);
    } finally {
      button.disabled = false;
    }
  }

  function logout() {
    clearAuthSession();
    $('#accountModal').classList.add('is-hidden');
    if (firestoreConfig().apiKey) showAuthScreen('login');
    else enterApp();
  }

  function firestoreUrl() {
    const config = firestoreConfig();
    if (!config.projectId) return '';
    const base = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(config.projectId)}/databases/(default)/documents/ocorrencias`;
    return config.apiKey ? `${base}?key=${encodeURIComponent(config.apiKey)}` : base;
  }

  function firestoreFields(incident) {
    const fields = {
      title: { stringValue: incident.title || '' },
      category: { stringValue: incident.category || 'Outro' },
      description: { stringValue: incident.description || '' },
      place: { stringValue: incident.place || '' },
      createdAt: { timestampValue: incident.created_at || new Date().toISOString() },
      deviceName: { stringValue: incident.device_name || 'Não informado' },
      createdByUid: { stringValue: (state.authSession && state.authSession.localId) || '' }
    };
    if (hasCoordinate(incident.latitude)) fields.latitude = { doubleValue: Number(incident.latitude) };
    if (hasCoordinate(incident.longitude)) fields.longitude = { doubleValue: Number(incident.longitude) };
    if (incident.photo) fields.photo = { stringValue: incident.photo };
    return fields;
  }

  function hasCoordinate(value) {
    return value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
  }

  function fieldValue(field) {
    if (!field) return null;
    const key = Object.keys(field)[0];
    if (key === 'integerValue' || key === 'doubleValue') return Number(field[key]);
    if (key === 'booleanValue') return Boolean(field[key]);
    return field[key];
  }

  function fromFirestore(document) {
    const fields = document.fields || {};
    const nameParts = (document.name || '').split('/');
    return {
      id: nameParts[nameParts.length - 1],
      remote_id: nameParts[nameParts.length - 1],
      title: fieldValue(fields.title) || 'Sem título',
      category: fieldValue(fields.category) || 'Outro',
      description: fieldValue(fields.description) || '',
      place: fieldValue(fields.place) || '',
      latitude: fieldValue(fields.latitude),
      longitude: fieldValue(fields.longitude),
      photo: fieldValue(fields.photo) || '',
      created_at: fieldValue(fields.createdAt) || document.createTime,
      device_name: fieldValue(fields.deviceName) || 'Não informado',
      sync_status: 1,
      is_remote: true
    };
  }

  async function remoteRequest(url, options = {}) {
    const token = await getValidIdToken(true);
    if (!token) throw new Error('Entre com um e-mail UFMT verificado.');
    const requestOptions = { ...options };
    requestOptions.headers = { ...(options.headers || {}), Authorization: `Bearer ${token}` };
    const response = await fetch(url, requestOptions);
    let data = {};
    try { data = await response.json(); } catch (_) { data = {}; }
    if (!response.ok) {
      const reason = data.error && data.error.message ? data.error.message : `Erro HTTP ${response.status}`;
      throw new Error(reason);
    }
    return data;
  }

  async function publishRemote(incident) {
    const url = firestoreUrl();
    if (!url) throw new Error('Configure o ID do projeto Firebase nas configurações.');
    if (!firestoreConfig().apiKey) throw new Error('Configure a Web API Key do Firebase.');
    if (!state.authSession || !state.authSession.emailVerified) throw new Error('Entre com sua conta institucional UFMT.');
    if (!isOnline()) throw new Error('Sem conexão com a internet.');
    const document = await remoteRequest(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: firestoreFields(incident) })
    });
    return (document.name || '').split('/').pop();
  }

  async function loadRemote() {
    const url = firestoreUrl();
    const config = firestoreConfig();
    if (!url) {
      setRemoteNotice('O Firestore ainda não está conectado. <button type="button" data-open-settings>Configurar agora</button>', true);
      state.remoteIncidents = [];
      renderRemote();
      renderMapMarkers();
      return;
    }
    if (!config.apiKey) {
      setRemoteNotice('Adicione a Web API Key para conectar o APK ao Firebase Authentication. <button type="button" data-open-settings>Configurar agora</button>', true);
      state.remoteIncidents = [];
      renderRemote();
      renderMapMarkers();
      return;
    }
    if (!state.authSession || !state.authSession.emailVerified) {
      setRemoteNotice('Entre com um e-mail @sou.ufmt.br ou @ic.ufmt.br verificado para acessar a comunidade. <button type="button" data-open-auth>Entrar</button>', true);
      state.remoteIncidents = [];
      renderRemote();
      renderMapMarkers();
      return;
    }
    if (!isOnline()) {
      setRemoteNotice('Sem conexão. Conecte-se à internet para carregar os dados remotos.');
      renderMapMarkers();
      return;
    }
    hideRemoteNotices();
    $('#remoteLoading').classList.remove('is-hidden');
    $('#remoteList').innerHTML = '';
    $('#mapStatus').textContent = 'Buscando ocorrências compartilhadas…';
    try {
      const separator = url.includes('?') ? '&' : '?';
      const data = await remoteRequest(`${url}${separator}pageSize=100`);
      state.remoteIncidents = (data.documents || []).map(fromFirestore)
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      renderRemote();
      renderMapMarkers();
    } catch (error) {
      setRemoteNotice(`Não foi possível consultar o Firestore: ${error.message}`);
      renderEmpty($('#remoteList'), '!', 'Falha ao carregar', 'Confira o projeto e as regras do Firestore.');
      renderMapMarkers();
    } finally {
      $('#remoteLoading').classList.add('is-hidden');
    }
  }

  function setRemoteNotice(message, isHtml = false) {
    ['#remoteNotice', '#mapNotice'].forEach((selector) => {
      const notice = $(selector);
      if (!notice) return;
      if (isHtml) notice.innerHTML = message;
      else notice.textContent = message;
      notice.classList.remove('is-hidden');
    });
  }

  function hideRemoteNotices() {
    ['#remoteNotice', '#mapNotice'].forEach((selector) => {
      const notice = $(selector);
      if (notice) notice.classList.add('is-hidden');
    });
  }

  function renderEmpty(container, icon, title, description) {
    container.innerHTML = `<div class="empty-state"><span>${escapeHtml(icon)}</span><strong>${escapeHtml(title)}</strong><small>${escapeHtml(description)}</small></div>`;
  }

  function incidentCard(incident, remote = false) {
    const icon = categoryIcons[incident.category] || categoryIcons.Outro;
    const status = remote || Number(incident.sync_status) === 1;
    return `<button class="incident-card" type="button" data-detail-id="${escapeHtml(incident.id)}" data-detail-source="${remote ? 'remote' : 'local'}">
      <span class="category-icon">${icon}</span>
      <span class="incident-body">
        <strong>${escapeHtml(incident.title)}</strong>
        <span class="incident-meta"><span>${escapeHtml(incident.category)}</span><span>•</span><span>${escapeHtml(formatDate(incident.created_at))}</span>${incident.place ? `<span>•</span><span>${escapeHtml(incident.place)}</span>` : ''}</span>
      </span>
      <span class="incident-side"><span class="badge ${status ? 'badge--synced' : 'badge--pending'}">${status ? (remote ? 'remoto' : 'enviado') : 'local'}</span><span class="chevron">›</span></span>
    </button>`;
  }

  function renderHome() {
    const total = state.incidents.length;
    const synced = state.incidents.filter((item) => Number(item.sync_status) === 1).length;
    $('#totalCount').textContent = total;
    $('#pendingCount').textContent = total - synced;
    $('#syncedCount').textContent = synced;
    const recent = state.incidents.slice(0, 3);
    if (!recent.length) {
      renderEmpty($('#recentList'), '＋', 'Nenhuma ocorrência', 'Seu primeiro registro aparecerá aqui.');
      return;
    }
    $('#recentList').innerHTML = recent.map((item) => incidentCard(item)).join('');
  }

  function renderLocal() {
    const query = ($('#localSearch').value || '').trim().toLocaleLowerCase('pt-BR');
    const filtered = state.incidents.filter((item) =>
      [item.title, item.category, item.place, item.description].join(' ').toLocaleLowerCase('pt-BR').includes(query));
    if (!filtered.length) {
      renderEmpty($('#localList'), '▤', query ? 'Nenhum resultado' : 'Nenhum registro local', query ? 'Tente buscar outro termo.' : 'Use a tela Registrar para inserir dados no SQLite.');
      return;
    }
    $('#localList').innerHTML = filtered.map((item) => incidentCard(item)).join('');
  }

  function renderRemote() {
    const query = ($('#remoteSearch').value || '').trim().toLocaleLowerCase('pt-BR');
    const filtered = state.remoteIncidents.filter((item) =>
      [item.title, item.category, item.place, item.description].join(' ').toLocaleLowerCase('pt-BR').includes(query));
    if (!filtered.length) {
      renderEmpty($('#remoteList'), '♧', query ? 'Nenhum resultado' : 'Nenhum registro remoto', query ? 'Tente buscar outro termo.' : 'As ocorrências inseridas no Firestore aparecerão aqui.');
      return;
    }
    $('#remoteList').innerHTML = filtered.map((item) => incidentCard(item, true)).join('');
  }

  function initMap() {
    if (state.map) {
      setTimeout(() => state.map.invalidateSize(), 80);
      return;
    }
    if (!window.L) {
      $('#mapStatus').textContent = 'Biblioteca do mapa indisponível';
      return;
    }
    state.map = L.map('campusMap', { zoomControl: false, attributionControl: true })
      .setView([UFMT_CUIABA.latitude, UFMT_CUIABA.longitude], UFMT_CUIABA.zoom);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    }).addTo(state.map);
    L.control.zoom({ position: 'topright' }).addTo(state.map);
    L.circle([UFMT_CUIABA.latitude, UFMT_CUIABA.longitude], {
      radius: 620,
      color: '#242379',
      weight: 2,
      opacity: 0.45,
      fillColor: '#242379',
      fillOpacity: 0.035,
      interactive: false
    }).addTo(state.map);
    state.mapMarkers = L.layerGroup().addTo(state.map);
    renderMapMarkers();
    setTimeout(() => state.map.invalidateSize(), 120);
  }

  function mapIcon(category) {
    const symbol = categoryIcons[category] || categoryIcons.Outro;
    return L.divIcon({
      className: 'ufmt-marker-wrap',
      html: `<div class="ufmt-map-marker"><span>${symbol}</span></div>`,
      iconSize: [36, 36],
      iconAnchor: [18, 34],
      popupAnchor: [0, -34]
    });
  }

  function mappedIncidents() {
    return state.remoteIncidents.filter((item) => hasCoordinate(item.latitude) && hasCoordinate(item.longitude));
  }

  function renderMapMarkers() {
    const mapped = mappedIncidents();
    $('#mapCount').textContent = mapped.length;
    $('#mapStatus').textContent = mapped.length
      ? `${mapped.length} ocorrência${mapped.length === 1 ? '' : 's'} compartilhada${mapped.length === 1 ? '' : 's'} no mapa`
      : 'Nenhuma ocorrência compartilhada com localização';

    const list = $('#mapIncidentList');
    if (!mapped.length) {
      list.innerHTML = '<div class="map-empty-inline">Registros enviados com GPS aparecerão aqui.</div>';
    } else {
      list.innerHTML = mapped.slice(0, 30).map((incident) => {
        const icon = categoryIcons[incident.category] || categoryIcons.Outro;
        return `<button class="map-incident-card" type="button" data-map-id="${escapeHtml(incident.id)}">
          <span class="category-icon">${icon}</span>
          <span><strong>${escapeHtml(incident.title)}</strong><small>${escapeHtml(incident.place || incident.category)}</small></span>
        </button>`;
      }).join('');
    }

    if (!state.mapMarkers) return;
    state.mapMarkers.clearLayers();
    state.mapMarkerById = {};
    mapped.forEach((incident) => {
      const marker = L.marker([Number(incident.latitude), Number(incident.longitude)], {
        icon: mapIcon(incident.category),
        title: incident.title
      });
      marker.bindPopup(`<div class="map-popup"><span>${escapeHtml(incident.category)}</span><strong>${escapeHtml(incident.title)}</strong><small>${escapeHtml(incident.place || formatDate(incident.created_at))}</small></div>`);
      marker.addTo(state.mapMarkers);
      state.mapMarkerById[String(incident.id)] = marker;
    });
  }

  function recenterMap() {
    if (!state.map) return;
    state.map.setView([UFMT_CUIABA.latitude, UFMT_CUIABA.longitude], UFMT_CUIABA.zoom, { animate: true });
  }

  function focusMapIncident(id) {
    const marker = state.mapMarkerById[String(id)];
    if (!state.map || !marker) return;
    const location = marker.getLatLng();
    state.map.setView(location, 18, { animate: true });
    marker.openPopup();
    $('#campusMap').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  async function refreshLocal() {
    state.incidents = await listLocal();
    renderHome();
    renderLocal();
  }

  function navigate(page) {
    const subtitles = { home: 'Visão geral', new: 'Nova ocorrência', local: 'Mapa coletivo', community: 'Dados remotos' };
    $$('.page').forEach((element) => element.classList.toggle('is-active', element.dataset.page === page));
    $$('.nav-item').forEach((element) => element.classList.toggle('is-active', element.dataset.go === page));
    $('#pageSubtitle').textContent = subtitles[page] || '';
    window.scrollTo(0, 0);
    if (page === 'home' || page === 'local') refreshLocal().catch((error) => notify(error.message, true));
    if (page === 'local') {
      setTimeout(initMap, 40);
      loadRemote();
    }
    if (page === 'community') loadRemote();
  }

  function clearPhoto() {
    state.photo = '';
    $('#photoPreview').classList.add('is-empty');
    $('#photoPreview').innerHTML = '<span>▧</span><small>Nenhuma foto adicionada</small>';
  }

  function setPhoto(dataUrl) {
    state.photo = dataUrl;
    $('#photoPreview').classList.remove('is-empty');
    $('#photoPreview').innerHTML = `<img src="${dataUrl}" alt="Prévia da ocorrência">`;
  }

  function choosePhoto(sourceType) {
    if (navigator.camera && window.Camera) {
      navigator.camera.getPicture((imageData) => {
        setPhoto(`data:image/jpeg;base64,${imageData}`);
      }, (message) => {
        if (message && !/cancel/i.test(message)) notify(`Não foi possível obter a foto: ${message}`, true);
      }, {
        quality: 45,
        destinationType: Camera.DestinationType.DATA_URL,
        sourceType,
        encodingType: Camera.EncodingType.JPEG,
        mediaType: Camera.MediaType.PICTURE,
        targetWidth: 900,
        targetHeight: 900,
        correctOrientation: true,
        saveToPhotoAlbum: false
      });
      return;
    }
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    if (sourceType === 'camera') input.capture = 'environment';
    input.addEventListener('change', () => {
      const file = input.files && input.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => setPhoto(reader.result);
      reader.readAsDataURL(file);
    });
    input.click();
  }

  function captureLocation() {
    const button = $('#locationButton');
    const status = $('#locationStatus');
    if (!navigator.geolocation) {
      notify('Geolocalização não disponível neste dispositivo.', true);
      return;
    }
    button.disabled = true;
    status.textContent = 'Buscando coordenadas…';
    navigator.geolocation.getCurrentPosition((position) => {
      state.latitude = Number(position.coords.latitude.toFixed(6));
      state.longitude = Number(position.coords.longitude.toFixed(6));
      status.textContent = `${state.latitude}, ${state.longitude} · precisão ${Math.round(position.coords.accuracy)} m`;
      button.disabled = false;
      notify('Localização capturada.');
    }, (error) => {
      button.disabled = false;
      status.textContent = 'Nenhuma coordenada capturada';
      const messages = { 1: 'Permissão de localização negada.', 2: 'Localização indisponível.', 3: 'Tempo esgotado ao buscar localização.' };
      notify(messages[error.code] || 'Não foi possível obter a localização.', true);
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 });
  }

  function resetForm() {
    $('#incidentForm').reset();
    $('#shareRemote').checked = true;
    $('#descriptionCount').textContent = '0/500';
    state.latitude = null;
    state.longitude = null;
    $('#locationStatus').textContent = 'Nenhuma coordenada capturada';
    clearPhoto();
    $$('.is-invalid').forEach((element) => element.classList.remove('is-invalid'));
  }

  function validateForm() {
    let valid = true;
    ['#title', '#category', '#description'].forEach((selector) => {
      const field = $(selector);
      const empty = !field.value.trim();
      field.classList.toggle('is-invalid', empty);
      if (empty) valid = false;
    });
    return valid;
  }

  async function saveIncident(event) {
    event.preventDefault();
    if (!validateForm()) {
      notify('Preencha título, categoria e descrição.', true);
      return;
    }
    const button = $('#saveButton');
    button.disabled = true;
    button.textContent = 'Salvando…';
    const incident = {
      title: $('#title').value.trim(),
      category: $('#category').value,
      description: $('#description').value.trim(),
      place: $('#place').value.trim(),
      latitude: state.latitude,
      longitude: state.longitude,
      photo: state.photo,
      created_at: new Date().toISOString(),
      device_name: deviceName(),
      wants_sync: $('#shareRemote').checked
    };
    try {
      const id = await insertLocal(incident);
      incident.id = id;
      let message = state.usingSQLite ? 'Ocorrência inserida no SQLite.' : 'Ocorrência salva localmente no navegador.';
      if (incident.wants_sync && firestoreUrl() && isOnline()) {
        try {
          const remoteId = await publishRemote(incident);
          await markSynced(id, remoteId);
          message = 'Ocorrência salva no SQLite e inserida no Firestore.';
        } catch (remoteError) {
          message = `Salva localmente. Envio pendente: ${remoteError.message}`;
        }
      } else if (incident.wants_sync && !firestoreUrl()) {
        message = 'Salva localmente. Configure o Firestore para compartilhar.';
      } else if (incident.wants_sync && !isOnline()) {
        message = 'Salva localmente. O envio ficou pendente por falta de conexão.';
      }
      await refreshLocal();
      resetForm();
      navigate('local');
      notify(message);
    } catch (error) {
      notify(`Falha ao salvar: ${error.message}`, true);
    } finally {
      button.disabled = false;
      button.textContent = 'Salvar ocorrência';
    }
  }

  async function syncPending() {
    const url = firestoreUrl();
    if (!url) {
      openSettings();
      notify('Informe o projeto Firebase antes de sincronizar.', true);
      return;
    }
    if (!firestoreConfig().apiKey || !state.authSession || !state.authSession.emailVerified) {
      showAuthScreen('login');
      notify('Entre com sua conta acadêmica antes de sincronizar.', true);
      return;
    }
    if (!isOnline()) {
      notify('Sem conexão para sincronizar.', true);
      return;
    }
    const pending = state.incidents.filter((item) => Number(item.sync_status) !== 1 && Number(item.wants_sync) !== 0);
    if (!pending.length) {
      notify('Não há registros pendentes de envio.');
      return;
    }
    const button = $('#syncButton');
    button.disabled = true;
    button.textContent = 'Enviando…';
    let success = 0;
    let failed = 0;
    for (const incident of pending) {
      try {
        const remoteId = await publishRemote(incident);
        await markSynced(incident.id, remoteId);
        success += 1;
      } catch (_) {
        failed += 1;
      }
    }
    await refreshLocal();
    button.disabled = false;
    button.textContent = '↑ Sincronizar';
    notify(failed ? `${success} enviado(s); ${failed} falhou/falharam.` : `${success} ocorrência(s) inserida(s) no Firestore.`, failed > 0);
  }

  function openSettings() {
    const config = firestoreConfig();
    $('#projectId').value = config.projectId;
    $('#apiKey').value = config.apiKey;
    $('#deviceDetails').textContent = deviceDescription();
    $('#settingsModal').classList.remove('is-hidden');
  }

  function closeSettings() {
    $('#settingsModal').classList.add('is-hidden');
  }

  function saveSettings() {
    const previous = firestoreConfig();
    const projectId = $('#projectId').value.trim();
    const apiKey = $('#apiKey').value.trim();
    if (!projectId) {
      $('#projectId').classList.add('is-invalid');
      notify('Informe o ID do projeto Firebase.', true);
      return;
    }
    if (!apiKey) {
      $('#apiKey').classList.add('is-invalid');
      notify('Informe a Web API Key para habilitar o login.', true);
      return;
    }
    $('#projectId').classList.remove('is-invalid');
    $('#apiKey').classList.remove('is-invalid');
    localStorage.setItem('firebase-project-id', projectId);
    localStorage.setItem('firebase-api-key', apiKey);
    if (previous.projectId !== projectId || previous.apiKey !== apiKey) clearAuthSession();
    closeSettings();
    notify('Configuração do Firebase salva. Faça login para continuar.');
    showAuthScreen('login');
  }

  function openAccount() {
    if (!state.authSession || !state.authSession.emailVerified) {
      showAuthScreen('login');
      return;
    }
    $('#accountEmail').textContent = state.authSession.email;
    $('#accountModal').classList.remove('is-hidden');
  }

  function openDetail(id, source) {
    const list = source === 'remote' ? state.remoteIncidents : state.incidents;
    const incident = list.find((item) => String(item.id) === String(id));
    if (!incident) return;
    const coordinates = hasCoordinate(incident.latitude) && hasCoordinate(incident.longitude);
    $('#detailContent').innerHTML = `
      ${incident.photo ? `<img class="detail-photo" src="${escapeHtml(incident.photo)}" alt="Foto da ocorrência">` : ''}
      <span class="detail-category">${escapeHtml(incident.category)}</span>
      <h2 id="detailTitle" class="detail-title">${escapeHtml(incident.title)}</h2>
      <p class="detail-description">${escapeHtml(incident.description)}</p>
      <div class="detail-grid">
        <div class="detail-info"><span>Local</span><strong>${escapeHtml(incident.place || 'Não informado')}</strong></div>
        <div class="detail-info"><span>Registrado em</span><strong>${escapeHtml(formatDate(incident.created_at))}</strong></div>
        <div class="detail-info"><span>Origem</span><strong>${source === 'remote' ? 'Firestore' : (Number(incident.sync_status) === 1 ? 'SQLite + Firestore' : 'SQLite local')}</strong></div>
        <div class="detail-info"><span>Dispositivo</span><strong>${escapeHtml(incident.device_name || 'Não informado')}</strong></div>
      </div>
      ${coordinates ? `<a class="detail-map-link" href="https://www.google.com/maps/search/?api=1&query=${Number(incident.latitude)},${Number(incident.longitude)}" target="_system">Abrir coordenadas no mapa</a>` : ''}`;
    $('#detailModal').classList.remove('is-hidden');
  }

  function bindEvents() {
    document.addEventListener('click', (event) => {
      const navigation = event.target.closest('[data-go]');
      if (navigation) navigate(navigation.dataset.go);
      const detail = event.target.closest('[data-detail-id]');
      if (detail) openDetail(detail.dataset.detailId, detail.dataset.detailSource);
      const mapIncident = event.target.closest('[data-map-id]');
      if (mapIncident) focusMapIncident(mapIncident.dataset.mapId);
      const authMode = event.target.closest('[data-auth-mode]');
      if (authMode) setAuthMode(authMode.dataset.authMode);
      if (event.target.closest('[data-open-auth]')) showAuthScreen('login');
      if (event.target.closest('[data-auth-logout]')) logout();
      if (event.target.closest('[data-open-settings]')) openSettings();
    });
    $('#loginForm').addEventListener('submit', signIn);
    $('#signupForm').addEventListener('submit', createAccount);
    $('#checkVerificationButton').addEventListener('click', checkEmailVerification);
    $('#resendVerificationButton').addEventListener('click', resendEmailVerification);
    $('#accountButton').addEventListener('click', openAccount);
    $('#logoutButton').addEventListener('click', logout);
    $$('[data-close-account]').forEach((element) => element.addEventListener('click', () => $('#accountModal').classList.add('is-hidden')));
    $('#settingsButton').addEventListener('click', openSettings);
    $$('[data-close-modal]').forEach((element) => element.addEventListener('click', closeSettings));
    $$('[data-close-detail]').forEach((element) => element.addEventListener('click', () => $('#detailModal').classList.add('is-hidden')));
    $('#saveSettingsButton').addEventListener('click', saveSettings);
    $('#locationButton').addEventListener('click', captureLocation);
    $('#cameraButton').addEventListener('click', () => choosePhoto(window.Camera ? Camera.PictureSourceType.CAMERA : 'camera'));
    $('#galleryButton').addEventListener('click', () => choosePhoto(window.Camera ? Camera.PictureSourceType.PHOTOLIBRARY : 'gallery'));
    $('#incidentForm').addEventListener('submit', saveIncident);
    $('#description').addEventListener('input', (event) => { $('#descriptionCount').textContent = `${event.target.value.length}/500`; });
    $('#localSearch').addEventListener('input', renderLocal);
    $('#remoteSearch').addEventListener('input', renderRemote);
    $('#refreshRemoteButton').addEventListener('click', loadRemote);
    $('#refreshMapButton').addEventListener('click', loadRemote);
    $('#recenterMapButton').addEventListener('click', recenterMap);
    $('#syncButton').addEventListener('click', syncPending);
    document.addEventListener('online', updateConnection);
    document.addEventListener('offline', updateConnection);
    window.addEventListener('online', updateConnection);
    window.addEventListener('offline', updateConnection);
    document.addEventListener('online', () => notify('Conexão restabelecida.'));
    window.addEventListener('online', () => notify('Conexão restabelecida.'));
  }

  async function init() {
    if (state.initialized) return;
    state.initialized = true;
    bindEvents();
    updateConnection();
    $('#deviceDetails').textContent = deviceDescription();
    try {
      await initDatabase();
      await refreshLocal();
    } catch (error) {
      notify(`Erro ao iniciar armazenamento: ${error.message}`, true);
    }
    await restoreAuthentication();
  }

  return { init };
})();

if (window.cordova) {
  document.addEventListener('deviceready', App.init, false);
} else {
  document.addEventListener('DOMContentLoaded', App.init, false);
}
