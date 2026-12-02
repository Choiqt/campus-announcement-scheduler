import 'package:flutter/material.dart';

import '../api/api_exception.dart';
import '../config.dart';

/// Shared loading / empty / error presentations so every screen reports
/// state the same way (requirement: loading, success, empty, validation,
/// authentication, authorization, network and server-error feedback).

class LoadingView extends StatelessWidget {
  const LoadingView({super.key, this.label = 'Loading...'});
  final String label;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Semantics(
        liveRegion: true,
        label: label,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const CircularProgressIndicator(),
            const SizedBox(height: 12),
            Text(label),
          ],
        ),
      ),
    );
  }
}

class EmptyView extends StatelessWidget {
  const EmptyView({super.key, required this.title, this.message, this.icon = Icons.inbox, this.action});
  final String title;
  final String? message;
  final IconData icon;
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 48, color: theme.colorScheme.outline),
            const SizedBox(height: 12),
            Text(title, style: theme.textTheme.titleMedium, textAlign: TextAlign.center),
            if (message != null) ...[
              const SizedBox(height: 6),
              Text(message!, textAlign: TextAlign.center, style: theme.textTheme.bodyMedium),
            ],
            if (action != null) ...[const SizedBox(height: 16), action!],
          ],
        ),
      ),
    );
  }
}

({IconData icon, String title}) describeError(Object error) {
  if (error is! ApiException) return (icon: Icons.error_outline, title: 'Unexpected problem');
  return switch (error.kind) {
    ApiErrorKind.network => (icon: Icons.wifi_off, title: 'Cannot reach the server'),
    ApiErrorKind.timeout => (icon: Icons.timer, title: 'The server is taking too long'),
    ApiErrorKind.unauthenticated => (icon: Icons.lock, title: 'Please sign in'),
    ApiErrorKind.forbidden => (icon: Icons.lock_outline, title: 'Not allowed'),
    ApiErrorKind.notFound => (icon: Icons.search_off, title: 'Not found'),
    ApiErrorKind.validation || ApiErrorKind.badRequest => (icon: Icons.error_outline, title: 'Please check the details'),
    ApiErrorKind.conflict => (icon: Icons.event_busy, title: 'That change is not possible right now'),
    ApiErrorKind.rateLimited => (icon: Icons.speed, title: 'Too many requests'),
    ApiErrorKind.server => (icon: Icons.cloud_off, title: 'Server problem'),
  };
}

String errorMessage(Object error) {
  if (error is ApiException) {
    final ref = error.correlationId != null && error.kind == ApiErrorKind.server ? ' (Reference: ${error.correlationId})' : '';
    final extra = error.kind == ApiErrorKind.network ? '\nAPI address: ${AppConfig.apiBaseUrl}' : '';
    return '${error.message}$ref$extra';
  }
  return 'Something unexpected happened. Please try again.';
}

class ErrorView extends StatelessWidget {
  const ErrorView({super.key, required this.error, this.onRetry});
  final Object error;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) {
    final d = describeError(error);
    final theme = Theme.of(context);
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Semantics(
          liveRegion: true,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(d.icon, size: 48, color: theme.colorScheme.error),
              const SizedBox(height: 12),
              Text(d.title, style: theme.textTheme.titleMedium),
              const SizedBox(height: 6),
              ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 480),
                child: SelectableText(errorMessage(error), textAlign: TextAlign.center),
              ),
              if (onRetry != null) ...[
                const SizedBox(height: 16),
                FilledButton.icon(onPressed: onRetry, icon: const Icon(Icons.refresh), label: const Text('Try again')),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

/// Inline banner for errors inside forms/dialogs.
class ErrorBanner extends StatelessWidget {
  const ErrorBanner({super.key, required this.error});
  final Object error;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final d = describeError(error);
    return Semantics(
      liveRegion: true,
      child: Container(
        width: double.infinity,
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(color: cs.errorContainer, borderRadius: BorderRadius.circular(8)),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Icon(d.icon, color: cs.onErrorContainer),
            const SizedBox(width: 10),
            Expanded(
              child: Text('${d.title}: ${errorMessage(error)}', style: TextStyle(color: cs.onErrorContainer)),
            ),
          ],
        ),
      ),
    );
  }
}

void showSnack(BuildContext context, String message, {bool error = false}) {
  final cs = Theme.of(context).colorScheme;
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(
      content: Text(message, style: error ? TextStyle(color: cs.onErrorContainer) : null),
      backgroundColor: error ? cs.errorContainer : null,
      behavior: SnackBarBehavior.floating,
      showCloseIcon: true,
    ));
}

/// Centers content and caps its width for readability on wide screens.
class MaxWidth extends StatelessWidget {
  const MaxWidth({super.key, required this.child, this.width = 960});
  final Widget child;
  final double width;

  @override
  Widget build(BuildContext context) {
    return Align(
      alignment: Alignment.topCenter,
      child: ConstrainedBox(constraints: BoxConstraints(maxWidth: width), child: child),
    );
  }
}
