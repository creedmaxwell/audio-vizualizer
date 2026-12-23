#pragma once

#include <atomic>
#include <memory>
#include <juce_gui_extra/juce_gui_extra.h>
#include "PluginProcessor.h"

class AsciiVizAudioProcessorEditor final
    : public juce::AudioProcessorEditor,
      private juce::Timer,
      private juce::AudioProcessorValueTreeState::Listener {
 public:
  explicit AsciiVizAudioProcessorEditor(AsciiVizAudioProcessor&);
  ~AsciiVizAudioProcessorEditor() override;

  void paint(juce::Graphics&) override;
  void resized() override;

 private:
  void timerCallback() override;
  void parameterChanged(const juce::String& parameterID, float newValue) override;

  void syncAllParamsToWeb();
  void handleParamFromWeb(const juce::var& payload);
  static std::optional<juce::WebBrowserComponent::Resource> getWebResource(const juce::String& url);

  AsciiVizAudioProcessor& audioProcessor;
  std::unique_ptr<juce::WebBrowserComponent> webView;
  std::atomic<bool> paramsDirty{false};
  std::atomic<bool> uiReady{false};
  double lastTickSec = 0.0;

  JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(AsciiVizAudioProcessorEditor)
};
