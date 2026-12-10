// app-core.js — DOM havolalari, umumiy holat, skroll
// (app.js bo'lib chiqarilgan; umumiy holat va funksiyalar window.App orqali)
window.App = window.App || {};
(() => {
  const App = window.App;
const { openOverlay, requestCloseOverlay, hasOverlay, confirmDialog, promptDialog } = window.RW;

  // Keng ekran (≥1200px): drawer doimiy yon panelga aylanadi (style.css'dagi
  // shu chegara bilan bir xil). Telefonda drawer avvalgidek ochilib-yopiladi.
  const wideMq = window.matchMedia('(min-width: 1200px)');
  const isWide = () => wideMq.matches;

  const messagesEl = document.getElementById('messages');
  const jumpBottomBtn = document.getElementById('jumpBottomBtn');
  const enterModeBtn = document.getElementById('enterModeBtn');
  const projectSwitcher = document.getElementById('projectSwitcher');
  const searchBtn = document.getElementById('searchBtn');
  const searchBar = document.getElementById('searchBar');
  const searchInput = document.getElementById('searchInput');
  const searchCount = document.getElementById('searchCount');
  const searchPrev = document.getElementById('searchPrev');
  const searchNext = document.getElementById('searchNext');
  const searchClose = document.getElementById('searchClose');
  const panelStatus = document.getElementById('panelStatus');
  const statusBody = document.getElementById('statusBody');
  const statusRefreshBtn = document.getElementById('statusRefreshBtn');
  const emergencyBox = document.getElementById('emergencyBox');
  const unbanForm = document.getElementById('unbanForm');
  const unbanIpInput = document.getElementById('unbanIp');
  const allowSshBtn = document.getElementById('allowSshBtn');
  const bannedList = document.getElementById('bannedList');
  const settingsBtn = document.getElementById('settingsBtn');
  const settingsSheet = document.getElementById('settingsSheet');
  const settingsOverlay = document.getElementById('settingsOverlay');
  const settingsCloseBtn = document.getElementById('settingsCloseBtn');
  const themeValue = document.getElementById('themeValue');
  const notifyValue = document.getElementById('notifyValue');
  const notifyGroup = document.getElementById('notifyGroup');
  const accountsValue = document.getElementById('accountsValue');
  const telegramValue = document.getElementById('telegramValue');
  const form = document.getElementById('composer');
  const input = document.getElementById('input');
  const sendBtn = document.getElementById('sendBtn');
  const stopBtn = document.getElementById('stopBtn');
  const statusDot = document.getElementById('statusDot');
  const cwdLabel = document.getElementById('cwdLabel');
  const logoutBtn = document.getElementById('logoutBtn');
  const clearChatBtn = document.getElementById('clearChatBtn');
  const modeBtn = document.getElementById('modeBtn');

  const themeBtn = document.getElementById('themeBtn');
  const notifyBtn = document.getElementById('notifyBtn');
  const filesBtn = document.getElementById('filesBtn');
  const filesBadge = document.getElementById('filesBadge');
  const drawer = document.getElementById('drawer');
  const drawerOverlay = document.getElementById('drawerOverlay');
  const drawerCloseBtn = document.getElementById('drawerCloseBtn');
  const drawerTabs = document.querySelectorAll('.drawer-tab');
  const panelProjects = document.getElementById('panelProjects');
  const panelFiles = document.getElementById('panelFiles');
  const panelBots = document.getElementById('panelBots');
  const botListEl = document.getElementById('botList');
  const pm2StatusBadge = document.getElementById('pm2StatusBadge');
  const rateLimitStats = document.getElementById('rateLimitStats');
  const rateLimitRefreshBtn = document.getElementById('rateLimitRefreshBtn');
  const addProjectBtn = document.getElementById('addProjectBtn');
  const limitBadge = document.getElementById('limitBadge');
  const projectListEl = document.getElementById('projectList');
  const fileBreadcrumbEl = document.getElementById('fileBreadcrumb');
  const gotoRootBtn = document.getElementById('gotoRootBtn');
  const fileTreeEl = document.getElementById('fileTree');
  const newFolderToggle = document.getElementById('newFolderToggle');
  const createFolderForm = document.getElementById('createFolderForm');
  const newFolderNameInput = document.getElementById('newFolderName');
  const uploadFileBtn = document.getElementById('uploadFileBtn');
  const uploadFileInput = document.getElementById('uploadFileInput');
  const uploadStatus = document.getElementById('uploadStatus');
  const fileDownloadBtn = document.getElementById('fileDownloadBtn');
  const fileViewerOverlay = document.getElementById('fileViewerOverlay');
  const fileViewer = document.getElementById('fileViewer');
  const fileViewerName = document.getElementById('fileViewerName');
  const fileViewerContent = document.getElementById('fileViewerContent');
  const fileViewerEditor = document.getElementById('fileViewerEditor');
  const fileEditBtn = document.getElementById('fileEditBtn');
  const fileSaveBtn = document.getElementById('fileSaveBtn');
  const fileViewerCloseBtn = document.getElementById('fileViewerCloseBtn');
  const attachmentRow = document.getElementById('attachmentRow');
  const composerFileInput = document.getElementById('composerFileInput');

  App.ws = null;
  App.botPollTimer = null;
  App.statusPollTimer = null;
  App.activeProjectPm2Name = null;
  // Files/images picked in the composer, waiting to go out with the next
  // sent message. Images are inlined as base64 (Claude vision); other files
  // are uploaded into the active project as soon as they're picked, so only
  // their name needs to travel with the chat message.
  App.pendingAttachments = [];
  App.busy = false;
  App.reconnectDelay = 1000;
  App.typingEl = null;
  App.projectsList = [];
  App.activeProjectId = null;
  App.currentDir = '.';
  // Non-null while browsing an absolute path outside the active loyiha/project
  // (e.g. via gotoRootBtn's "/root'ga o'tish"). Kept independent of
  // activeProjectId so jumping there never sends switch_project (Claude's
  // active conversation/session stays untouched).
  App.browseRoot = null;
  App.lastCwd = '';
  App.isSwitching = false;
  App.prevPending = new Map();
  App.currentFilePath = null;
  App.currentFileEditable = false;

  // ---------------- skroll boshqaruvi ----------------
  // Avval `scrollToBottom()` har bir xabarda SHARTSIZ chaqirilardi: Claude
  // yozayotganda yuqoriga chiqib biror narsani o'qimoqchi bo'lsangiz, keyingi
  // blok sizni pastga tortib tushirardi. Endi avtomatik skroll faqat
  // foydalanuvchi allaqachon pastda bo'lsa ishlaydi; aks holda pastda "↓"
  // tugmasi paydo bo'ladi.
  const STICK_THRESHOLD_PX = 80;
  let stickToBottom = true;

  // ---------------- chizish maqsadi (tarix uchun DocumentFragment) ----------------
  // Tarix qayta chizilayotganda (`session_state`, "oldingi xabarlar") barcha
  // `add*` funksiyalari ekranga emas, DocumentFragment'ga yozadi — DOM bir
  // marta yangilanadi. Avval 500 tagacha voqea birma-bir qo'shilib, har
  // birida `scrollToBottom()` `scrollHeight`ni o'qirdi (majburiy layout) —
  // telefonda sahifa bir necha soniya qotardi.
  App.fragmentTarget = null;
  App.replaying = false;
  function renderTarget() { return App.fragmentTarget || messagesEl; }

  function distanceFromBottom() {
    return messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight;
  }

  function updateJumpButton() {
    if (!jumpBottomBtn) return;
    jumpBottomBtn.classList.toggle('hidden', stickToBottom);
  }

  messagesEl.addEventListener('scroll', () => {
    stickToBottom = distanceFromBottom() < STICK_THRESHOLD_PX;
    if (stickToBottom) jumpBottomBtn.classList.remove('unread');
    updateJumpButton();
  });

  // `force` — foydalanuvchining o'z amali (xabar yuborish, loyiha almashish,
  // tarixni qayta chizish) uchun: bunda skroll har doim pastga tushadi.
  function scrollToBottom(force) {
    // Tarix chizilayotganda chaqirilmaydi — oxirida bir marta.
    if (App.replaying) return;
    if (force) {
      stickToBottom = true;
      jumpBottomBtn.classList.remove('unread');
    }
    if (!stickToBottom) {
      // Pastda emasmiz — yangi xabar kelganini "↓" tugmasida belgilaymiz.
      jumpBottomBtn.classList.add('unread');
      updateJumpButton();
      return;
    }
    messagesEl.scrollTop = messagesEl.scrollHeight;
    updateJumpButton();
  }

  if (jumpBottomBtn) {
    jumpBottomBtn.addEventListener('click', () => {
      messagesEl.scrollTo({ top: messagesEl.scrollHeight, behavior: 'smooth' });
      stickToBottom = true;
      jumpBottomBtn.classList.remove('unread');
      updateJumpButton();
    });
  }

  Object.assign(App, { openOverlay, requestCloseOverlay, hasOverlay, confirmDialog, promptDialog, wideMq, isWide, messagesEl, enterModeBtn, projectSwitcher, searchBtn, searchBar, searchInput, searchCount, searchPrev, searchNext, searchClose, panelStatus, statusBody, statusRefreshBtn, emergencyBox, unbanForm, unbanIpInput, allowSshBtn, bannedList, settingsBtn, settingsSheet, settingsOverlay, settingsCloseBtn, themeValue, notifyValue, notifyGroup, accountsValue, telegramValue, form, input, sendBtn, stopBtn, statusDot, cwdLabel, logoutBtn, clearChatBtn, modeBtn, themeBtn, notifyBtn, filesBtn, filesBadge, drawer, drawerOverlay, drawerCloseBtn, drawerTabs, panelProjects, panelFiles, panelBots, botListEl, pm2StatusBadge, rateLimitStats, rateLimitRefreshBtn, addProjectBtn, limitBadge, projectListEl, fileBreadcrumbEl, gotoRootBtn, fileTreeEl, newFolderToggle, createFolderForm, newFolderNameInput, uploadFileBtn, uploadFileInput, uploadStatus, fileDownloadBtn, fileViewerOverlay, fileViewer, fileViewerName, fileViewerContent, fileViewerEditor, fileEditBtn, fileSaveBtn, fileViewerCloseBtn, attachmentRow, composerFileInput, renderTarget, scrollToBottom });
})();
