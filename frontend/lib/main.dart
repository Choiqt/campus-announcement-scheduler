import 'package:flutter/material.dart';

import 'config.dart';
import 'screens/home_shell.dart';
import 'screens/login_screen.dart';
import 'state/session.dart';

void main() {
  runApp(const CampusAnnouncementApp());
}

class CampusAnnouncementApp extends StatefulWidget {
  const CampusAnnouncementApp({super.key});

  @override
  State<CampusAnnouncementApp> createState() => _CampusAnnouncementAppState();
}

class _CampusAnnouncementAppState extends State<CampusAnnouncementApp> {
  final _navigatorKey = GlobalKey<NavigatorState>();
  final _session = Session();

  @override
  void initState() {
    super.initState();
    // When the session ends (sign-out or expiry), close any open detail/form pages.
    _session.addListener(() {
      if (!_session.isSignedIn) _navigatorKey.currentState?.popUntil((r) => r.isFirst);
    });
  }

  @override
  void dispose() {
    _session.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final scheme = ColorScheme.fromSeed(seedColor: const Color(0xFF14478A));
    return SessionScope(
      session: _session,
      child: MaterialApp(
        title: AppConfig.appName,
        navigatorKey: _navigatorKey,
        debugShowCheckedModeBanner: false,
        theme: ThemeData(
          colorScheme: scheme,
          useMaterial3: true,
          inputDecorationTheme: const InputDecorationTheme(border: OutlineInputBorder()),
        ),
        home: const _AuthGate(),
      ),
    );
  }
}

class _AuthGate extends StatelessWidget {
  const _AuthGate();

  @override
  Widget build(BuildContext context) {
    final session = SessionScope.of(context);
    return session.isSignedIn ? const HomeShell() : const LoginScreen();
  }
}
