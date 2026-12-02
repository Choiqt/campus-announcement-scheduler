import 'package:flutter/widgets.dart';

import '../api/api_client.dart';
import '../config.dart';
import '../models.dart';

/// Holds the signed-in user and the API client. The token is kept in memory
/// only (not in localStorage), so closing the tab ends the session.
class Session extends ChangeNotifier {
  Session({ApiClient? api}) : api = api ?? ApiClient(baseUrl: AppConfig.apiBaseUrl) {
    this.api.onUnauthenticated = _expire;
  }

  final ApiClient api;
  AppUser? user;
  DateTime? expiresAt;

  /// Message shown on the sign-in screen (e.g. "session expired").
  String? notice;

  bool get isSignedIn => user != null;

  Future<void> login(String username, String password) async {
    final json = await api.post('/api/auth/login', body: {'username': username.trim(), 'password': password});
    api.token = json['token'] as String;
    user = AppUser.fromJson(Map<String, dynamic>.from(json['user'] as Map));
    expiresAt = DateTime.tryParse(json['expiresAt'].toString())?.toLocal();
    notice = null;
    notifyListeners();
  }

  Future<void> logout({String? message}) async {
    try {
      if (api.token != null) await api.post('/api/auth/logout');
    } catch (_) {
      // Logging out locally is still correct if the server is unreachable.
    }
    _clear(message);
  }

  void _expire() => _clear('Your session has expired. Please sign in again.');

  void _clear(String? message) {
    api.token = null;
    user = null;
    expiresAt = null;
    notice = message;
    notifyListeners();
  }
}

/// Makes the [Session] available to every route below the MaterialApp.
class SessionScope extends InheritedNotifier<Session> {
  const SessionScope({super.key, required Session session, required super.child}) : super(notifier: session);

  /// Use in build methods: rebuilds when the session changes.
  static Session of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<SessionScope>()!.notifier!;

  /// Use in callbacks / initState: no rebuild dependency.
  static Session read(BuildContext context) =>
      context.getInheritedWidgetOfExactType<SessionScope>()!.notifier!;
}
