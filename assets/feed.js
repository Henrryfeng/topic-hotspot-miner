window.TR.feed = {
  state: { corpus: [], cursor: 0 },
  onData() {
    window.TR.newsUpdate?.();
  },
  panel() {
    location.hash = "news";
  },
  scanHistory() {
    location.hash = "news";
  },
  calibrate() {
    location.hash = "news";
  },
};
