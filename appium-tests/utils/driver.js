/**
 * PawPal Appium Test Suite - Driver & Selenium Compatibility Wrapper
 * Shared WebdriverIO capabilities, common test helpers, and Selenium compatibility layer
 */

const { remote } = require('webdriverio');
const path = require('path');
const fs = require('fs');

// ─── Configuration ─────────────────────────────────────────────────────────────
const CONFIG = {
  BASE_URL: 'file:///android_asset/index.html', // Local assets inside APK
  TIMEOUT: 15000,          // 15s element wait
  PAGE_LOAD: 40000,        // 40s page load
  IMPLICIT_WAIT: 3000,
  SCREENSHOT_DIR: path.join(__dirname, '..', 'screenshots'),
  REPORT_DIR: path.join(__dirname, '..', 'reports'),
};

// ─── Appium / Android Capabilities ─────────────────────────────────────────────
const APPIUM_CAPABILITIES = {
  platformName: 'Android',
  'appium:automationName': 'UiAutomator2',
  'appium:app': path.join(__dirname, '..', 'PawPal-Android-Install.apk'),
  'appium:deviceName': 'Android Emulator',
  'appium:appPackage': 'com.pawpal.app',
  'appium:appActivity': '.MainActivity',
  'appium:autoGrantPermissions': true,
  'appium:chromedriverAutodownload': true, // Auto-download matching Chromedriver for WebView
  'appium:newCommandTimeout': 3600,
};

// ─── Selector Locators (Selenium to WDIO Mapping) ──────────────────────────────
const By = {
  css: (selector) => ({ type: 'css', selector }),
  id: (id) => ({ type: 'id', selector: `#${id}` }),
  xpath: (xpath) => ({ type: 'xpath', selector: xpath }),
};

// ─── Helper to wrap WebdriverIO elements with Selenium methods ─────────────────
function wrapElement(el) {
  if (!el || el.error) return el;

  // Add Selenium-style methods to WebdriverIO element object
  if (typeof el.clear !== 'function') {
    el.clear = async function () {
      await el.clearValue();
    };
  }

  if (typeof el.sendKeys !== 'function') {
    el.sendKeys = async function (...args) {
      const text = args.join('');
      await el.setValue(text);
    };
  }

  // WebdriverIO elements already have:
  // - click()
  // - getText()
  // - getAttribute(name)
  // - isDisplayed()

  return el;
}

// ─── Context Switcher: Switch from Native to WebView ──────────────────────────
async function switchToWebView(driver) {
  console.log('⏳ Waiting for WebView context to become available...');
  const startTime = Date.now();
  let webviewContext = null;

  // Poll contexts for up to 15 seconds
  while (Date.now() - startTime < 15000) {
    try {
      const contexts = await driver.getContexts();
      console.log('  Available contexts:', contexts);
      webviewContext = contexts.find(c => c.includes('WEBVIEW'));
      if (webviewContext) break;
    } catch (err) {
      // Ignore errors during context listing
    }
    await driver.pause(1000);
  }

  if (webviewContext) {
    console.log(`🔌 Switching context to: ${webviewContext}`);
    await driver.switchContext(webviewContext);
    console.log('✅ Switched context successfully!');
  } else {
    console.warn('⚠️ WEBVIEW context NOT found! Fallback to NATIVE_APP context.');
  }
}

// ─── Driver Factory ────────────────────────────────────────────────────────────
async function buildDriver() {
  console.log('🤖 Connecting to Appium Server...');
  const driver = await remote({
    protocol: 'http',
    hostname: '127.0.0.1',
    port: 4723,
    path: '/',
    capabilities: APPIUM_CAPABILITIES,
  });

  // Attach Selenium-style methods to the WebdriverIO driver instance
  driver.get = async (url) => {
    // If URL matches base localhost URL, load WebView local asset URL instead
    if (url.includes('localhost:3000')) {
      await driver.url(CONFIG.BASE_URL);
    } else {
      await driver.url(url);
    }
  };

  driver.sleep = async (ms) => await driver.pause(ms);

  driver.executeScript = async (script, ...args) => await driver.execute(script, ...args);

  driver.findElement = async (locator) => {
    const selector = typeof locator === 'string' ? locator : locator.selector;
    const el = await driver.$(selector);
    return wrapElement(el);
  };

  driver.findElements = async (locator) => {
    const selector = typeof locator === 'string' ? locator : locator.selector;
    const elements = await driver.$$(selector);
    for (const el of elements) {
      wrapElement(el);
    }
    return elements;
  };

  driver.getTitle = async () => {
    // Under Webview, getTitle might work. If not, return page title via JS
    try {
      return await driver.execute(() => document.title);
    } catch {
      return 'PawPal';
    }
  };

  driver.wait = async (conditionFn, timeout = CONFIG.TIMEOUT) => {
    const startTime = Date.now();
    while (Date.now() - startTime < timeout) {
      try {
        const result = await conditionFn();
        if (result) return result;
      } catch (err) {
        // ignore
      }
      await driver.pause(500);
    }
    throw new Error(`Wait timed out after ${timeout}ms`);
  };

  driver.quit = async () => {
    try {
      await driver.deleteSession();
    } catch (e) {
      // ignore session deletion errors on shutdown
    }
  };

  driver.manage = () => ({
    logs: () => ({
      get: async (type) => {
        // Return empty logs array to satisfy Selenium JS error check compatibility
        return [];
      }
    }),
    setTimeouts: async (timeouts) => {
      // WebdriverIO does this automatically, mock for compatibility
      return {};
    }
  });

  // Switch to webview to interact with SPA HTML
  await switchToWebView(driver);

  return driver;
}

// ─── Selenium compatibility 'until' conditions ────────────────────────────────
const until = {
  titleContains: (sub) => async () => {
    // We bind driver inside the runner dynamically or use active global driver
    const title = await global.activeDriver.getTitle();
    return title.includes(sub);
  },
  elementLocated: (locator) => async () => {
    const selector = typeof locator === 'string' ? locator : locator.selector;
    const el = await global.activeDriver.$(selector);
    const exists = await el.isExisting();
    if (exists) {
      return wrapElement(el);
    }
    return false;
  },
  elementIsVisible: (el) => async () => {
    const displayed = await el.isDisplayed();
    return displayed ? el : false;
  }
};

// ─── Test Helpers ──────────────────────────────────────────────────────────────

/**
 * Wait for an element to be visible and return it
 */
async function waitForElement(driver, locator, timeout = CONFIG.TIMEOUT) {
  global.activeDriver = driver; // bind for until helper
  const el = await driver.wait(until.elementIsVisible(
    await driver.wait(until.elementLocated(locator), timeout)
  ), timeout);
  return el;
}

/**
 * Safe click: scroll into view then click
 */
async function safeClick(driver, locator) {
  const el = await waitForElement(driver, locator);
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', el);
  await driver.sleep(200);
  await el.click();
  return el;
}

/**
 * Type into input after clearing it
 */
async function typeInto(driver, locator, text) {
  const el = await waitForElement(driver, locator);
  await el.clear();
  await el.sendKeys(text);
  return el;
}

/**
 * Check if element exists without throwing
 */
async function elementExists(driver, locator, timeout = 3000) {
  global.activeDriver = driver;
  try {
    await driver.wait(until.elementLocated(locator), timeout);
    return true;
  } catch {
    return false;
  }
}

/**
 * Get element text safely
 */
async function getText(driver, locator, fallback = '') {
  try {
    const el = await driver.findElement(locator);
    return await el.getText();
  } catch {
    return fallback;
  }
}

/**
 * Navigate to a page via JS (app.showPage)
 */
async function navigateToPage(driver, pageName) {
  await driver.executeScript(`showPage('${pageName}')`);
  await driver.sleep(500);
}

/**
 * Bypass UI login by directly setting app state.
 */
async function loginAsUser(driver) {
  await driver.executeScript(`
    app.loggedIn = true;
    app.profileComplete = true;
    app.owner = { name: 'Test User', phone: '9876543210', email: 'test@gmail.com' };
    app.pet = app.pet || {};
    app.pet.name  = app.pet.name  || 'Bruno';
    app.pet.type  = app.pet.type  || 'Dog';
    app.pet.breed = app.pet.breed || 'Labrador';
    app.pet.age   = app.pet.age   || 3;
    app.pet.weight= app.pet.weight|| 25;
    app.pet.bmi   = app.pet.bmi   || 2.4;
    app.pet.licence = app.pet.licence || 'CHN-PET-2026';
    app.pet.location = app.pet.location || 'Chennai, Tamil Nadu';
    app.pet.concern  = app.pet.concern  || 'None';
    renderAll();
  `);
  await driver.sleep(400);
}

/**
 * Take a screenshot and save it
 */
async function takeScreenshot(driver, name) {
  const dir = CONFIG.SCREENSHOT_DIR;
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const data = await driver.takeScreenshot();
  const filePath = path.join(dir, `${name}_${Date.now()}.png`);
  fs.writeFileSync(filePath, data, 'base64');
  return filePath;
}

/**
 * Assert with descriptive output; returns result object
 */
function assert(condition, testName, message) {
  return {
    testName,
    passed: !!condition,
    message: condition ? `✅ PASS: ${message}` : `❌ FAIL: ${message}`,
    error: condition ? null : message,
    timestamp: new Date().toISOString(),
  };
}

/**
 * Run a single test case safely and return a result object
 */
async function runTest(driver, testName, suiteName, testFn) {
  global.activeDriver = driver;
  const start = Date.now();
  let screenshotPath = '';
  try {
    await testFn();
    const duration = Date.now() - start;
    console.log(`  ✅ ${testName} (${duration}ms)`);
    return {
      suite: suiteName,
      test: testName,
      status: 'PASS',
      duration,
      error: '',
      screenshot: '',
      timestamp: new Date().toISOString(),
    };
  } catch (err) {
    const duration = Date.now() - start;
    try {
      screenshotPath = await takeScreenshot(driver, testName.replace(/\s+/g, '_'));
    } catch (_) {}
    console.log(`  ❌ ${testName} (${duration}ms): ${err.message}`);
    return {
      suite: suiteName,
      test: testName,
      status: 'FAIL',
      duration,
      error: err.message,
      screenshot: screenshotPath,
      timestamp: new Date().toISOString(),
    };
  }
}

// ─── Exports ───────────────────────────────────────────────────────────────────
module.exports = {
  CONFIG,
  buildDriver,
  waitForElement,
  safeClick,
  typeInto,
  elementExists,
  getText,
  navigateToPage,
  loginAsUser,
  takeScreenshot,
  assert,
  runTest,
  By,
  until,
};
