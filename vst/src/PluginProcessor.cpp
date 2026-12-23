#include "PluginProcessor.h"
#include "PluginEditor.h"

AsciiVizAudioProcessor::AsciiVizAudioProcessor()
    : AudioProcessor(BusesProperties()
                         .withInput("Input", juce::AudioChannelSet::stereo(), true)
                         .withOutput("Output", juce::AudioChannelSet::stereo(), true)),
      apvts(*this, nullptr, "PARAMETERS", createParameterLayout()) {}

const std::array<const char*, 11>& AsciiVizAudioProcessor::getAllParamIds() noexcept {
  static const std::array<const char*, 11> kIds = {
      "subject",
      "palette",
      "asciiStyle",
      "cellSize",
      "reactivity",
      "colorReact",
      "reverbDepth",
      "ditherAmount",
      "bloomAmount",
      "scanlines",
      "invert",
  };
  return kIds;
}

juce::AudioProcessorValueTreeState::ParameterLayout AsciiVizAudioProcessor::createParameterLayout() {
  std::vector<std::unique_ptr<juce::RangedAudioParameter>> params;

  params.push_back(std::make_unique<juce::AudioParameterChoice>(
      juce::ParameterID{"subject", 1}, "Subject",
      juce::StringArray{
          "Eye", "Rose", "Liquid Orb", "Cymatics", "Vortex", "Sacred", "Terrain",
          "Waves", "Cosmos", "Grains", "Glitch", "Nebula"
      }, 0));

  params.push_back(std::make_unique<juce::AudioParameterChoice>(
      juce::ParameterID{"palette", 1}, "Palette",
      juce::StringArray{"Chroma", "Neon", "Crimson", "Bone", "Acid", "Ultraviolet", "Amber"}, 0));

  params.push_back(std::make_unique<juce::AudioParameterChoice>(
      juce::ParameterID{"asciiStyle", 1}, "Glyph Ramp",
      juce::StringArray{"Auto (Timbre)", "Classic ASCII", "Halftone Dots", "Glitch"}, 0));

  params.push_back(std::make_unique<juce::AudioParameterFloat>(
      juce::ParameterID{"cellSize", 1}, "Cell Size",
      juce::NormalisableRange<float>(4.0f, 16.0f, 1.0f), 6.0f));

  params.push_back(std::make_unique<juce::AudioParameterFloat>(
      juce::ParameterID{"reactivity", 1}, "Impulse Gain",
      juce::NormalisableRange<float>(0.2f, 2.0f, 0.01f), 1.10f));

  params.push_back(std::make_unique<juce::AudioParameterFloat>(
      juce::ParameterID{"colorReact", 1}, "Color React",
      juce::NormalisableRange<float>(0.0f, 1.5f, 0.01f), 1.05f));

  params.push_back(std::make_unique<juce::AudioParameterFloat>(
      juce::ParameterID{"reverbDepth", 1}, "Reverb Trails",
      juce::NormalisableRange<float>(0.0f, 1.5f, 0.01f), 1.0f));

  params.push_back(std::make_unique<juce::AudioParameterFloat>(
      juce::ParameterID{"ditherAmount", 1}, "Bayer Dither",
      juce::NormalisableRange<float>(0.0f, 1.0f, 0.01f), 0.72f));

  params.push_back(std::make_unique<juce::AudioParameterFloat>(
      juce::ParameterID{"bloomAmount", 1}, "Neo Glow",
      juce::NormalisableRange<float>(0.0f, 1.2f, 0.01f), 0.75f));

  params.push_back(std::make_unique<juce::AudioParameterFloat>(
      juce::ParameterID{"scanlines", 1}, "Scanlines",
      juce::NormalisableRange<float>(0.0f, 1.0f, 0.01f), 0.20f));

  params.push_back(std::make_unique<juce::AudioParameterBool>(
      juce::ParameterID{"invert", 1}, "Paper Invert", false));

  return {params.begin(), params.end()};
}

void AsciiVizAudioProcessor::prepareToPlay(double sampleRate, int /*samplesPerBlock*/) {
  analyzer.prepare(sampleRate);
}

void AsciiVizAudioProcessor::releaseResources() {}

bool AsciiVizAudioProcessor::isBusesLayoutSupported(const BusesLayout& layouts) const {
  const auto mainOut = layouts.getMainOutputChannelSet();
  const auto mainIn = layouts.getMainInputChannelSet();
  if (mainOut != juce::AudioChannelSet::mono() && mainOut != juce::AudioChannelSet::stereo()) {
    return false;
  }
  return mainOut == mainIn;
}

void AsciiVizAudioProcessor::processBlock(juce::AudioBuffer<float>& buffer, juce::MidiBuffer& /*midi*/) {
  juce::ScopedNoDenormals noDenormals;

  const auto totalNumInputChannels = getTotalNumInputChannels();
  const auto totalNumOutputChannels = getTotalNumOutputChannels();
  for (int ch = totalNumInputChannels; ch < totalNumOutputChannels; ++ch) {
    buffer.clear(ch, 0, buffer.getNumSamples());
  }

  // Zero-latency transparent passthrough: copy stereo samples into lock-free analysis ring
  const int numSamples = buffer.getNumSamples();
  if (numSamples > 0 && totalNumInputChannels > 0) {
    const float* left = buffer.getReadPointer(0);
    const float* right = totalNumInputChannels > 1 ? buffer.getReadPointer(1) : left;
    analyzer.pushStereoSamples(left, right, numSamples);
  }
}

juce::AudioProcessorEditor* AsciiVizAudioProcessor::createEditor() {
  return new AsciiVizAudioProcessorEditor(*this);
}

void AsciiVizAudioProcessor::getStateInformation(juce::MemoryBlock& destData) {
  auto state = apvts.copyState();
  std::unique_ptr<juce::XmlElement> xml(state.createXml());
  copyXmlToBinary(*xml, destData);
}

void AsciiVizAudioProcessor::setStateInformation(const void* data, int sizeInBytes) {
  std::unique_ptr<juce::XmlElement> xml(getXmlFromBinary(data, sizeInBytes));
  if (xml != nullptr && xml->hasTagName(apvts.state.getType())) {
    apvts.replaceState(juce::ValueTree::fromXml(*xml));
  }
}

juce::AudioProcessor* JUCE_CALLTYPE createPluginFilter() {
  return new AsciiVizAudioProcessor();
}
