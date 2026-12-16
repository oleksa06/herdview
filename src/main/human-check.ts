/**
 * Pages that won't let anyone through until a person proves they are one: Cloudflare's
 * "Just a moment…", a CAPTCHA to tick or solve, and the like. Agents can't (and mustn't)
 * pass these; the browser panel spots them and calls the user instead. Each check is a
 * few lines run in the page: add a service by adding an entry.
 */

/** Visible and big enough to be a thing to click (not a hidden or 1-px helper frame). */
const HELPERS = `
  var seen = function (sel) {
    return [].some.call(document.querySelectorAll(sel), function (el) {
      var r = el.getBoundingClientRect(), s = getComputedStyle(el)
      return r.width >= 120 && r.height >= 50 && s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity > 0.1
    })
  }
  var script = function (text) { return [].some.call(document.scripts, function (s) { return (s.src + s.textContent).indexOf(text) >= 0 }) }
`

/** Service name → a JS expression true while its check is on the page. */
export const HUMAN_CHECKS: { name: string; test: string }[] = [
  // Cloudflare's full-page challenge ("Just a moment…", "Verify you are human").
  { name: 'Cloudflare', test: `!!document.querySelector('#challenge-form, #challenge-stage, #challenge-running, #cf-challenge-running') || script('_cf_chl_opt') || script('/cdn-cgi/challenge-platform/h/') && /just a moment|attention required|один момент/i.test(document.title)` },
  // hCaptcha: the box to tick or the picture puzzle.
  { name: 'hCaptcha', test: `seen('iframe[src*="hcaptcha.com"][src*="frame=checkbox"], iframe[src*="hcaptcha.com"][src*="frame=challenge"]')` },
  // reCAPTCHA v2: "I'm not a robot" or its picture puzzle (the invisible v3 badge is no check).
  { name: 'reCAPTCHA', test: `seen('iframe[src*="/recaptcha/"][src*="/anchor"]:not([src*="size=invisible"]), iframe[src*="/recaptcha/"][src*="/bframe"]')` },
  // DataDome, GeeTest, Arkose (FunCaptcha), AWS WAF.
  { name: 'DataDome', test: `seen('iframe[src*="captcha-delivery.com"]')` },
  { name: 'GeeTest', test: `seen('.geetest_panel, .geetest_box, .geetest_holder')` },
  { name: 'Arkose', test: `seen('iframe[src*="arkoselabs.com"], iframe[src*="funcaptcha.com"]')` },
  { name: 'AWS WAF', test: `!!document.querySelector('#captcha-container awswaf-captcha, awswaf-captcha') || script('awswaf') && /captcha/i.test(document.title)` },
  // Google's "unusual traffic from your computer network".
  { name: 'Google', test: `/(^|\\.)google\\.[a-z.]+$/.test(location.hostname) && location.pathname.indexOf('/sorry/') === 0` }
]

/** One script for all the checks: the first that holds, by name, or null. */
export const HUMAN_CHECK_SCRIPT = `(function () {
  try {
    ${HELPERS}
    ${HUMAN_CHECKS.map((c) => `if (${c.test}) return ${JSON.stringify(c.name)}`).join('\n    ')}
  } catch (e) {}
  return null
})()`
