// Only the root homepage follows the browser language.
const url = new URL(location.href);
const preferred = navigator.languages?.[0] || navigator.language;
const useEnglish = preferred && !/^zh(?:-|$)/i.test(preferred);

if (url.searchParams.get("lang") === "zh") {
  if (!useEnglish) {
    url.searchParams.delete("lang");
    history.replaceState(history.state, "", url);
  }
} else if (useEnglish) {
  location.replace("/en/" + url.search + url.hash);
}
