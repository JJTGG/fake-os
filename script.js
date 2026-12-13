let use24Hour = false;
let dragEnabled = true;
let highestZ = 10;

const taskbarApps = document.getElementById('taskbar-apps');

if (localStorage.getItem('darkMode') === 'true') {
  document.body.classList.add('dark-mode');
  document.getElementById('toggle-dark').checked = true;
}

if (localStorage.getItem('use24Hour') === 'true') {
  use24Hour = true;
  document.getElementById('toggle-24h').checked = true;
}

if (localStorage.getItem('dragEnabled') === 'false') {
  dragEnabled = false;
  document.getElementById('toggle-drag').checked = false;
}

function bringToFront(windowEl) {
  highestZ++;
  windowEl.style.zIndex = highestZ;
}

function updateClock() {
  const now = new Date();
  let hours = now.getHours();
  const minutes = String(now.getMinutes()).padStart(2, '0');
  let suffix = '';

  if (!use24Hour) {
    suffix = hours >= 12 ? '\nPM' : '\nAM';
    hours = hours % 12 || 12;
  }
  document.getElementById('clock').textContent = `${String(hours).padStart(2, '0')}:${minutes}${suffix}`;
}

updateClock();
setInterval(updateClock, 1000);

const startBtn = document.getElementById('start-btn');
const startMenu = document.getElementById('start-menu');

startBtn.addEventListener('click', () => {
  startMenu.classList.toggle('hidden');
  const isOpen = !startMenu.classList.contains('hidden');
  startBtn.setAttribute('aria-expanded', String(isOpen));
  if (isOpen) {
    document.getElementById('app-search').focus();
  }
});

document.addEventListener('click', (event) => {
  if (!startMenu.contains(event.target) && !startBtn.contains(event.target)) {
    startMenu.classList.add('hidden');
    startBtn.setAttribute('aria-expanded', 'false');
  }
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    startMenu.classList.add('hidden');
    startBtn.setAttribute('aria-expanded', 'false');
  }
});

document.getElementById('app-search').addEventListener('input', (event) => {
  const query = event.target.value.toLowerCase().trim();
  document.querySelectorAll('#app-list button').forEach((item) => {
    item.classList.toggle('hidden', !item.textContent.toLowerCase().includes(query));
  });
});

const installButton = document.getElementById('install-app');
const systemStatus = document.getElementById('system-status');
let installPrompt = null;

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  installPrompt = event;
  installButton.classList.remove('hidden');
});

installButton.addEventListener('click', async () => {
  if (!installPrompt) return;

  installButton.disabled = true;
  try {
    installPrompt.prompt();
    await installPrompt.userChoice;
    installPrompt = null;
    installButton.classList.add('hidden');
  } catch (error) {
    systemStatus.textContent = 'Install unavailable';
    console.error('App installation failed:', error);
  } finally {
    installButton.disabled = false;
  }
});

window.addEventListener('appinstalled', () => {
  installPrompt = null;
  installButton.classList.add('hidden');
  systemStatus.textContent = 'Installed';
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js')
    .then(() => navigator.serviceWorker.ready)
    .then(() => {
      systemStatus.textContent = 'Offline ready';
      systemStatus.title = 'This desktop is available offline';
    })
    .catch((error) => {
      systemStatus.textContent = 'Offline unavailable';
      console.error('Service worker registration failed:', error);
    });
} else {
  systemStatus.textContent = 'Offline unsupported';
}

function makeDraggable(windowEl) {
  const header = windowEl.querySelector('.window-header');
  let offsetX = 0;
  let offsetY = 0;
  let isDragging = false;

  function startDrag(x, y) {
    if (!dragEnabled) return;
    isDragging = true;
    const rect = windowEl.getBoundingClientRect();
    offsetX = x - rect.left;
    offsetY = y - rect.top;
  }

  function moveDrag(x, y) {
    if (!isDragging) return;

    const windowWidth = windowEl.offsetWidth;
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const taskbarHeight = 48;

    let newLeft = x - offsetX;
    let newTop = y - offsetY;

    newLeft = Math.max(-(windowWidth - 40), Math.min(newLeft, viewportWidth - 40));
    newTop = Math.max(0, Math.min(newTop, viewportHeight - taskbarHeight - 40));

    windowEl.style.left = `${newLeft}px`;
    windowEl.style.top = `${newTop}px`;
  }

  function endDrag() {
    isDragging = false;
  }

  header.addEventListener('mousedown', (e) => startDrag(e.clientX, e.clientY));
  document.addEventListener('mousemove', (e) => moveDrag(e.clientX, e.clientY));
  document.addEventListener('mouseup', endDrag);

  header.addEventListener('touchstart', (e) => {
    const touch = e.touches[0];
    startDrag(touch.clientX, touch.clientY);
  });
  document.addEventListener('touchmove', (e) => {
    const touch = e.touches[0];
    moveDrag(touch.clientX, touch.clientY);
  });
  document.addEventListener('touchend', endDrag);
}

// Handles open/close/minimize/focus/taskbar for one app window.
// appTriggers is an array so both the Start menu item and the desktop icon can open the same app.
function setupWindow(windowEl, appTriggers, appName) {
  const closeBtn = windowEl.querySelector('.close-btn');
  const minimizeBtn = windowEl.querySelector('.minimize-btn');
  let taskbarBtn = null;

  function addTaskbarBtn() {
    if (taskbarBtn) return;
    taskbarBtn = document.createElement('button');
    taskbarBtn.textContent = appName;
    taskbarBtn.classList.add('taskbar-item');
    taskbarBtn.addEventListener('click', () => {
      windowEl.classList.remove('hidden');
      bringToFront(windowEl);
      removeTaskbarBtn();
    });
    taskbarApps.appendChild(taskbarBtn);
  }

  function removeTaskbarBtn() {
    if (taskbarBtn) {
      taskbarBtn.remove();
      taskbarBtn = null;
    }
  }

  function openApp() {
    if (windowEl.classList.contains('hidden')) {
      windowEl.classList.remove('hidden');
    }
    bringToFront(windowEl);
    removeTaskbarBtn();
    startMenu.classList.add('hidden');
    startBtn.setAttribute('aria-expanded', 'false');
  }

  appTriggers.forEach((trigger) => {
    trigger.addEventListener('click', openApp);
    trigger.addEventListener('dblclick', openApp);
  });

  windowEl.addEventListener('mousedown', () => bringToFront(windowEl));
  windowEl.addEventListener('touchstart', () => bringToFront(windowEl));

  closeBtn.addEventListener('click', () => {
    windowEl.classList.add('hidden');
    removeTaskbarBtn();
  });

  minimizeBtn.addEventListener('click', () => {
    windowEl.classList.add('hidden');
    addTaskbarBtn();
  });
}

const notesWindow = document.getElementById('notes-window');
const notesLink = document.querySelector('#app-list [data-app="notes"]');
const notesIcon = document.querySelector('.desktop-icon[data-app="notes"]');
const notesTextarea = document.getElementById('notes-textarea');

notesTextarea.value = localStorage.getItem('notes') || '';

notesTextarea.addEventListener('input', () => {
  localStorage.setItem('notes', notesTextarea.value);
});

setupWindow(notesWindow, [notesLink, notesIcon], 'Notes');
makeDraggable(notesWindow);

const calcWindow = document.getElementById('calculator-window');
const calcLink = document.querySelector('#app-list [data-app="calculator"]');
const calcIcon = document.querySelector('.desktop-icon[data-app="calculator"]');
const calcDisplay = document.getElementById('calc-display');

let calcValues = [];
let calcCurrentNumber = '';

function calculate(values) {
  // First pass: handle × and ÷ (higher precedence)
  let step1 = [values[0]];
  for (let i = 1; i < values.length; i += 2) {
    const op = values[i];
    const num = values[i + 1];
    if (op === '*' || op === '/') {
      const prev = step1.pop();
      step1.push(op === '*' ? prev * num : prev / num);
    } else {
      step1.push(op, num);
    }
  }

  // Second pass: handle + and -
  let result = step1[0];
  for (let i = 1; i < step1.length; i += 2) {
    const op = step1[i];
    const num = step1[i + 1];
    result = op === '+' ? result + num : result - num;
  }

  return result;
}

document.querySelectorAll('#calc-buttons button').forEach((btn) => {
  btn.addEventListener('click', () => {
    const val = btn.dataset.val;

    if (btn.id === 'calc-equals') {
      if (calcCurrentNumber === '') {
        calcDisplay.value = 'Error';
        calcValues = [];
        return;
      }

      calcValues.push(parseFloat(calcCurrentNumber));

      try {
        const result = calculate(calcValues);

        if (!Number.isFinite(result)) {
          throw new Error('Invalid calculation');
        }

        calcDisplay.value = result;
      } catch {
        calcDisplay.value = 'Error';
      }

      calcValues = [];
      calcCurrentNumber = '';
      return;
    }

    if (['+', '-', '*', '/'].includes(val)) {
      if (calcCurrentNumber === '') {
        if (val === '-' && calcValues.length === 0) {
          calcCurrentNumber = '-';
          calcDisplay.value = '-';
        }
        return;
      }

      calcValues.push(parseFloat(calcCurrentNumber), val);
      calcCurrentNumber = '';
      calcDisplay.value += val;
    } else {
      if (val === '.' && (calcCurrentNumber.includes('.') || calcCurrentNumber === '-')) {
        return;
      }
      calcCurrentNumber += val;
      calcDisplay.value += val;
    }
  });
});

document.getElementById('calc-clear').addEventListener('click', () => {
  calcDisplay.value = '';
  calcValues = [];
  calcCurrentNumber = '';
});

setupWindow(calcWindow, [calcLink, calcIcon], 'Calculator');
makeDraggable(calcWindow);

const filesWindow = document.getElementById('files-window');
const filesLink = document.querySelector('#app-list [data-app="files"]');
const filesIcon = document.querySelector('.desktop-icon[data-app="files"]');
setupWindow(filesWindow, [filesLink, filesIcon], 'Files');
makeDraggable(filesWindow);

const settingsWindow = document.getElementById('settings-window');
const settingsLink = document.querySelector('#app-list [data-app="settings"]');
const settingsIcon = document.querySelector('.desktop-icon[data-app="settings"]');

document.getElementById('toggle-dark').addEventListener('change', (e) => {
  document.body.classList.toggle('dark-mode', e.target.checked);
  localStorage.setItem('darkMode', e.target.checked);
});

document.getElementById('toggle-24h').addEventListener('change', (e) => {
  use24Hour = e.target.checked;
  localStorage.setItem('use24Hour', e.target.checked);
  updateClock();
});

document.getElementById('toggle-drag').addEventListener('change', (e) => {
  dragEnabled = e.target.checked;
  localStorage.setItem('dragEnabled', e.target.checked);
});

setupWindow(settingsWindow, [settingsLink, settingsIcon], 'Settings');
makeDraggable(settingsWindow);

document.querySelectorAll('.desktop-icon').forEach((icon) => {
  icon.addEventListener('click', () => {
    document.querySelectorAll('.desktop-icon').forEach((i) => i.classList.remove('selected'));
    icon.classList.add('selected');
  });
});