import 'package:flutter/foundation.dart';

/// Client configuration. Contains NO secrets: a compiled web client is public,
/// so anything placed here can be read by anyone who opens the site.
class AppConfig {
  AppConfig._();

  /// Override at build/run time:
  ///   flutter run -d chrome --dart-define=API_BASE_URL=http://127.0.0.1:8080
  static const String _definedBaseUrl = String.fromEnvironment('API_BASE_URL');

  static String get apiBaseUrl {
    if (_definedBaseUrl.isNotEmpty) {
      return _definedBaseUrl.endsWith('/')
          ? _definedBaseUrl.substring(0, _definedBaseUrl.length - 1)
          : _definedBaseUrl;
    }
    // A release build is normally served by the API itself (same origin).
    if (kReleaseMode) return Uri.base.origin;
    // `flutter run` serves the app from its own dev port; the API runs on 8080.
    return 'http://127.0.0.1:8080';
  }

  static const Duration requestTimeout = Duration(seconds: 15);
  static const String appName = 'Campus Announcement Scheduler';
}
