chrome.action.onClicked.addListener((tab) => {
  if (tab.id && tab.url && tab.url.includes("youtube.com")) {
    chrome.tabs.sendMessage(tab.id, { action: "TOGGLE_UI" }).catch(() => {
    });
  }
});