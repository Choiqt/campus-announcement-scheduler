import 'package:flutter/material.dart';

import '../api/api_exception.dart';
import '../config.dart';
import '../state/session.dart';
import '../widgets/state_views.dart';
import 'board_screen.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _formKey = GlobalKey<FormState>();
  final _username = TextEditingController();
  final _password = TextEditingController();
  final _passwordFocus = FocusNode();
  bool _obscure = true;
  bool _busy = false;
  Object? _error;

  @override
  void dispose() {
    _username.dispose();
    _password.dispose();
    _passwordFocus.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_busy) return;
    if (!(_formKey.currentState?.validate() ?? false)) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await SessionScope.read(context).login(_username.text, _password.text);
      // AuthGate swaps to the home shell automatically.
    } catch (e) {
      if (mounted) setState(() => _error = e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final session = SessionScope.of(context);
    final theme = Theme.of(context);
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(16),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: Card(
                child: Padding(
                  padding: const EdgeInsets.all(24),
                  child: Form(
                    key: _formKey,
                    child: AutofillGroup(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Icon(Icons.campaign, size: 48, color: theme.colorScheme.primary),
                          const SizedBox(height: 8),
                          Text(AppConfig.appName, textAlign: TextAlign.center, style: theme.textTheme.headlineSmall),
                          const SizedBox(height: 4),
                          Text('Sign in to reserve and review broadcast slots',
                              textAlign: TextAlign.center, style: theme.textTheme.bodyMedium),
                          const SizedBox(height: 24),
                          if (session.notice != null) ...[
                            Semantics(
                              liveRegion: true,
                              child: Container(
                                padding: const EdgeInsets.all(12),
                                decoration: BoxDecoration(
                                  color: theme.colorScheme.secondaryContainer,
                                  borderRadius: BorderRadius.circular(8),
                                ),
                                child: Text(session.notice!, style: TextStyle(color: theme.colorScheme.onSecondaryContainer)),
                              ),
                            ),
                            const SizedBox(height: 16),
                          ],
                          TextFormField(
                            controller: _username,
                            autofocus: true,
                            autofillHints: const [AutofillHints.username],
                            textInputAction: TextInputAction.next,
                            decoration: const InputDecoration(labelText: 'Username', prefixIcon: Icon(Icons.person_outline)),
                            validator: (v) => (v ?? '').trim().isEmpty ? 'Enter your username.' : null,
                            onFieldSubmitted: (_) => _passwordFocus.requestFocus(),
                          ),
                          const SizedBox(height: 12),
                          TextFormField(
                            controller: _password,
                            focusNode: _passwordFocus,
                            obscureText: _obscure,
                            autofillHints: const [AutofillHints.password],
                            textInputAction: TextInputAction.done,
                            decoration: InputDecoration(
                              labelText: 'Password',
                              prefixIcon: const Icon(Icons.lock_outline),
                              suffixIcon: IconButton(
                                tooltip: _obscure ? 'Show password' : 'Hide password',
                                icon: Icon(_obscure ? Icons.visibility : Icons.visibility_off),
                                onPressed: () => setState(() => _obscure = !_obscure),
                              ),
                            ),
                            validator: (v) => (v ?? '').isEmpty ? 'Enter your password.' : null,
                            onFieldSubmitted: (_) => _submit(),
                          ),
                          const SizedBox(height: 16),
                          if (_error != null) ...[
                            _LoginError(error: _error!),
                            const SizedBox(height: 16),
                          ],
                          FilledButton(
                            onPressed: _busy ? null : _submit,
                            child: Padding(
                              padding: const EdgeInsets.symmetric(vertical: 12),
                              child: _busy
                                  ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2))
                                  : const Text('Sign in'),
                            ),
                          ),
                          const SizedBox(height: 12),
                          TextButton.icon(
                            onPressed: () => Navigator.of(context).push(
                              MaterialPageRoute<void>(builder: (_) => const BoardScreen(standalone: true)),
                            ),
                            icon: const Icon(Icons.tv),
                            label: const Text('View public announcement board'),
                          ),
                          const Divider(height: 32),
                          Text(
                            'Lab demo accounts (fictional): organizer1, organizer2, approver1, admin1.\n'
                            'The password is printed by "npm run setup" in the backend.',
                            style: theme.textTheme.bodySmall,
                            textAlign: TextAlign.center,
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _LoginError extends StatelessWidget {
  const _LoginError({required this.error});
  final Object error;

  @override
  Widget build(BuildContext context) {
    // Invalid credentials and lockouts get a plain message; other failures use the shared banner.
    if (error is ApiException) {
      final e = error as ApiException;
      if (e.code == 'INVALID_CREDENTIALS' || e.code == 'LOGIN_LOCKED' || e.code == 'RATE_LIMITED') {
        final cs = Theme.of(context).colorScheme;
        return Semantics(
          liveRegion: true,
          child: Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(color: cs.errorContainer, borderRadius: BorderRadius.circular(8)),
            child: Row(children: [
              Icon(e.code == 'INVALID_CREDENTIALS' ? Icons.error_outline : Icons.lock_clock, color: cs.onErrorContainer),
              const SizedBox(width: 10),
              Expanded(child: Text(e.message, style: TextStyle(color: cs.onErrorContainer))),
            ]),
          ),
        );
      }
    }
    return ErrorBanner(error: error);
  }
}
