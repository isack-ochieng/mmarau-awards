const profileUrl = window.location.href.split("#")[0];
const shareTitle = document.title.replace(" | MMU Awards", "");
const shareText = "Vote for " + shareTitle + " in the MMU Awards at Maasai Mara University.";

const nativeShare = document.querySelector("#native-share");
const copyButton = document.querySelector("#copy-profile");
const shareMessage = document.querySelector("#share-message");

nativeShare?.addEventListener("click", async () => {
  if (navigator.share) {
    try {
      await navigator.share({ title: shareTitle, text: shareText, url: profileUrl });
      shareMessage.textContent = "Share sheet opened.";
    } catch (error) {
      if (error.name !== "AbortError") shareMessage.textContent = "Sharing was not completed. You can use one of the share links or copy the URL.";
    }
    return;
  }
  await copyProfileUrl();
});

copyButton?.addEventListener("click", copyProfileUrl);

async function copyProfileUrl() {
  try {
    await navigator.clipboard.writeText(profileUrl);
    shareMessage.textContent = "Nominee profile link copied.";
  } catch {
    shareMessage.textContent = "Copy this page address from your browser's address bar.";
  }
}
