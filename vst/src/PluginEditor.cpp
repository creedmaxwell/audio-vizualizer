#include "PluginEditor.h"
#include "BinaryData.h"

#include <cstring>
#include <vector>

namespace {

std::optional<juce::WebBrowserComponent::Resource> makeResource(const char* data, int size, const char* mimeType) {
  if (data == nullptr || size <= 0) return std::nullopt;
  std::vector<std::byte> bytes(static_cast<size_t>(size));
  std::memcpy(bytes.data(), data, static_cast<size_t>(size));
  return juce::WebBrowserComponent::Resource{std::move(bytes), juce::String(mimeType)};
}

} // namespace

AsciiVizAudioProcessorEditor::AsciiVizAudioProcessorEditor(AsciiVizAudioProcessor& p)
    : AudioProcessorEditor(&p), audioProcessor(p) {
  setResizable(true, true);
  setResizeLimits(520, 380, 3840, 2160);
  setSize(980, 640);

  auto options = juce::WebBrowserComponent::Options{}
                     .withNativeIntegrationEnabled()
                     .withResourceProvider([](const juce::String& url) { return getWebResource(url); })
                     .withEventListener("uiReady", [this](const juce::var&) {
                       uiReady.store(true, std::memory_order_release);
                       paramsDirty.store(true, std::memory_order_release);
                     })
                     .withEventListener("setParam", [this](const juce::var& payload) {
                       handleParamFromWeb(payload);
                     });

#if JUCE_WINDOWS
  auto userDataDir = juce::File::getSpecialLocation(juce::File::SpecialLocationType::tempDirectory)
                         .getChildFile("ASCIIImpulseVST3_WebView2");
  userDataDir.createDirectory();
  options = options
                .withBackend(juce::WebBrowserComponent::Options::Backend::webview2)
                .withWinWebView2Options(
                    juce::WebBrowserComponent::Options::WinWebView2{}.withUserDataFolder(userDataDir));
#endif

  webView = std::make_unique<juce::WebBrowserComponent>(options);
  addAndMakeVisible(*webView);
  webView->goToURL(juce::WebBrowserComponent::getResourceProviderRoot());

  for (const char* id : AsciiVizAudioProcessor::getAllParamIds()) {
    audioProcessor.getAPVTS().addParameterListener(id, this);
  }

  lastTickSec = juce::Time::getMillisecondCounterHiRes() * 0.001;
  startTimerHz(60);
}

AsciiVizAudioProcessorEditor::~AsciiVizAudioProcessorEditor() {
  stopTimer();
  for (const char* id : AsciiVizAudioProcessor::getAllParamIds()) {
    audioProcessor.getAPVTS().removeParameterListener(id, this);
  }
  webView.reset();
}

void AsciiVizAudioProcessorEditor::paint(juce::Graphics& g) {
  g.fillAll(juce::Colour::fromRGB(5, 5, 7));
}

void AsciiVizAudioProcessorEditor::resized() {
  if (webView != nullptr) {
    webView->setBounds(getLocalBounds());
  }
}

void AsciiVizAudioProcessorEditor::parameterChanged(const juce::String& /*parameterID*/, float /*newValue*/) {
  paramsDirty.store(true, std::memory_order_release);
}

void AsciiVizAudioProcessorEditor::syncAllParamsToWeb() {
  if (webView == nullptr || !uiReady.load(std::memory_order_acquire)) return;

  auto* obj = new juce::DynamicObject();
  auto& apvts = audioProcessor.getAPVTS();
  for (const char* id : AsciiVizAudioProcessor::getAllParamIds()) {
    if (auto* raw = apvts.getRawParameterValue(id)) {
      const float val = raw->load();
      if (std::strcmp(id, "invert") == 0) {
        obj->setProperty(id, val >= 0.5f);
      } else {
        obj->setProperty(id, static_cast<double>(val));
      }
    }
  }
  webView->emitEventIfBrowserIsVisible("paramsSync", juce::var(obj));
}

void AsciiVizAudioProcessorEditor::handleParamFromWeb(const juce::var& payload) {
  if (!payload.isObject()) return;
  const auto id = payload.getProperty("id", "").toString();
  const auto valVar = payload.getProperty("value", juce::var());
  if (id.isEmpty() || valVar.isVoid()) return;

  if (auto* param = audioProcessor.getAPVTS().getParameter(id)) {
    const float rawValue = static_cast<float>(static_cast<double>(valVar));
    const float norm = param->convertTo0to1(rawValue);
    param->beginChangeGesture();
    param->setValueNotifyingHost(norm);
    param->endChangeGesture();
  }
}

void AsciiVizAudioProcessorEditor::timerCallback() {
  if (webView == nullptr) return;

  const double nowSec = juce::Time::getMillisecondCounterHiRes() * 0.001;
  const float dt = static_cast<float>(nowSec - lastTickSec);
  lastTickSec = nowSec;

  if (paramsDirty.exchange(false, std::memory_order_acquire)) {
    syncAllParamsToWeb();
  }

  if (!uiReady.load(std::memory_order_acquire)) return;

  const auto& f = audioProcessor.getAnalyzer().analyzeLatest(dt);

  auto* obj = new juce::DynamicObject();
  obj->setProperty("rms", static_cast<double>(f.rms));
  obj->setProperty("peak", static_cast<double>(f.peak));
  obj->setProperty("isPlaying", f.isPlaying);
  obj->setProperty("energy", static_cast<double>(f.energy));
  obj->setProperty("pace", static_cast<double>(f.pace));
  obj->setProperty("impulse", static_cast<double>(f.impulse));
  obj->setProperty("bassImpulse", static_cast<double>(f.bassImpulse));
  obj->setProperty("midImpulse", static_cast<double>(f.midImpulse));
  obj->setProperty("highImpulse", static_cast<double>(f.highImpulse));
  obj->setProperty("subBass", static_cast<double>(f.subBass));
  obj->setProperty("bass", static_cast<double>(f.bass));
  obj->setProperty("lowMid", static_cast<double>(f.lowMid));
  obj->setProperty("mid", static_cast<double>(f.mid));
  obj->setProperty("highMid", static_cast<double>(f.highMid));
  obj->setProperty("air", static_cast<double>(f.air));
  obj->setProperty("brightness", static_cast<double>(f.brightness));
  obj->setProperty("roughness", static_cast<double>(f.roughness));
  obj->setProperty("warmth", static_cast<double>(f.warmth));
  obj->setProperty("harmonicity", static_cast<double>(f.harmonicity));
  obj->setProperty("reverbSpace", static_cast<double>(f.reverbSpace));
  obj->setProperty("decayTail", static_cast<double>(f.decayTail));
  obj->setProperty("sustainFloor", static_cast<double>(f.sustainFloor));
  obj->setProperty("stereoWidth", static_cast<double>(f.stereoWidth));
  obj->setProperty("stereoBalance", static_cast<double>(f.stereoBalance));

  juce::Array<juce::var> bandsArr;
  bandsArr.ensureStorageAllocated(32);
  for (float b : f.bands) {
    bandsArr.add(static_cast<double>(b));
  }
  obj->setProperty("bands", bandsArr);

  webView->emitEventIfBrowserIsVisible("audioFrame", juce::var(obj));
}

std::optional<juce::WebBrowserComponent::Resource> AsciiVizAudioProcessorEditor::getWebResource(
    const juce::String& url) {
  auto path = url;
  if (path.contains("://")) {
    path = path.fromFirstOccurrenceOf("://", false, false)
               .fromFirstOccurrenceOf("/", false, false);
  }
  if (path.contains("?")) {
    path = path.upToFirstOccurrenceOf("?", false, false);
  }
  while (path.startsWithChar('/') || path.startsWith("./")) {
    path = path.startsWith("./") ? path.substring(2) : path.substring(1);
  }

  if (path.isEmpty() || path == "index.html") {
    return makeResource(BinaryData::index_html, BinaryData::index_htmlSize, "text/html; charset=utf-8");
  }
  if (path == "app.js") {
    return makeResource(BinaryData::app_js, BinaryData::app_jsSize, "text/javascript; charset=utf-8");
  }
  if (path == "app.css") {
    return makeResource(BinaryData::app_css, BinaryData::app_cssSize, "text/css; charset=utf-8");
  }
  return std::nullopt;
}
