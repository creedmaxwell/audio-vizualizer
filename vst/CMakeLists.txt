cmake_minimum_required(VERSION 3.22)
project(ASCIIImpulseViz VERSION 1.0.0 LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)

include(FetchContent)

# On Windows, automatically download Microsoft.Web.WebView2 SDK NuGet package before loading JUCE
if(WIN32 AND NOT DEFINED JUCE_WEBVIEW2_PACKAGE_LOCATION)
    set(WEBVIEW2_VERSION "1.0.2903.40")
    set(_webview2_root "${CMAKE_BINARY_DIR}/_deps/webview2")
    set(_webview2_dir "${_webview2_root}/Microsoft.Web.WebView2.${WEBVIEW2_VERSION}")
    if(NOT EXISTS "${_webview2_dir}/build/native/include/WebView2.h")
        file(MAKE_DIRECTORY "${_webview2_root}")
        set(_webview2_nupkg "${_webview2_root}/Microsoft.Web.WebView2.${WEBVIEW2_VERSION}.nupkg")
        message(STATUS "Downloading Microsoft.Web.WebView2 ${WEBVIEW2_VERSION} NuGet package...")
        file(DOWNLOAD
            "https://www.nuget.org/api/v2/package/Microsoft.Web.WebView2/${WEBVIEW2_VERSION}"
            "${_webview2_nupkg}"
            STATUS _dl_status
        )
        list(GET _dl_status 0 _dl_code)
        if(NOT _dl_code EQUAL 0)
            message(FATAL_ERROR "Failed to download WebView2 NuGet package: ${_dl_status}")
        endif()
        file(ARCHIVE_EXTRACT INPUT "${_webview2_nupkg}" DESTINATION "${_webview2_dir}")
    endif()
    set(JUCE_WEBVIEW2_PACKAGE_LOCATION "${_webview2_root}" CACHE PATH "WebView2 NuGet package location" FORCE)
endif()

# Automatically fetch JUCE 8 (includes WebView2 / WKWebView native bridge support)
FetchContent_Declare(
    JUCE
    GIT_REPOSITORY https://github.com/juce-framework/JUCE.git
    GIT_TAG        8.0.6
    GIT_SHALLOW    TRUE
)
FetchContent_MakeAvailable(JUCE)

# Verify built web bundle exists before embedding into the VST3 binary
set(WEB_DIST_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../web/dist")
foreach(_asset index.html app.js app.css)
    if(NOT EXISTS "${WEB_DIST_DIR}/${_asset}")
        message(FATAL_ERROR "Missing ${WEB_DIST_DIR}/${_asset}. Run `npm --prefix web install && npm --prefix web run build` first.")
    endif()
endforeach()

juce_add_binary_data(ASCIIVizWebAssets
    SOURCES
        "${WEB_DIST_DIR}/index.html"
        "${WEB_DIST_DIR}/app.js"
        "${WEB_DIST_DIR}/app.css"
)

set(PLUGIN_FORMATS VST3 Standalone)
if(APPLE)
    list(APPEND PLUGIN_FORMATS AU)
endif()

juce_add_plugin(ASCIIImpulse
    COMPANY_NAME "ASCIIImpulse"
    PLUGIN_MANUFACTURER_CODE Asvz
    PLUGIN_CODE Ascv
    FORMATS ${PLUGIN_FORMATS}
    PRODUCT_NAME "ASCII Impulse Visualizer"
    IS_SYNTH FALSE
    NEEDS_MIDI_INPUT FALSE
    NEEDS_MIDI_OUTPUT FALSE
    IS_MIDI_EFFECT FALSE
    EDITOR_WANTS_KEYBOARD_FOCUS FALSE
    COPY_PLUGIN_AFTER_BUILD FALSE
    VST3_CATEGORIES "Fx" "Analyzer"
    NEEDS_WEBVIEW2 TRUE
)

target_sources(ASCIIImpulse
    PRIVATE
        src/PluginProcessor.h
        src/PluginProcessor.cpp
        src/PluginEditor.h
        src/PluginEditor.cpp
        dsp/AudioAnalyzer.hpp
)

target_compile_definitions(ASCIIImpulse
    PUBLIC
        JUCE_WEB_BROWSER=1
        JUCE_USE_CURL=0
        JUCE_VST3_CAN_REPLACE_VST2=0
        $<$<PLATFORM_ID:Windows>:JUCE_USE_WIN_WEBVIEW2_WITH_STATIC_LINKING=1>
)

target_link_libraries(ASCIIImpulse
    PRIVATE
        ASCIIVizWebAssets
        juce::juce_audio_utils
        juce::juce_gui_extra
    PUBLIC
        juce::juce_recommended_config_flags
        juce::juce_recommended_lto_flags
        juce::juce_recommended_warning_flags
)
