import 'package:flutter/material.dart';

import '../api/api_exception.dart';
import '../format.dart';
import '../models.dart';
import '../state/session.dart';
import '../validators.dart';
import '../widgets/state_views.dart';
import '../widgets/status_chip.dart';

/// Create an announcement for a chosen slot. Submitting reserves the slot.
/// Client validation gives quick feedback; server errors (authoritative) are
/// shown under the matching field.
class AnnouncementFormScreen extends StatefulWidget {
  const AnnouncementFormScreen({super.key, required this.slot, required this.channel});
  final Slot slot;
  final Channel channel;

  @override
  State<AnnouncementFormScreen> createState() => _AnnouncementFormScreenState();
}

class _AnnouncementFormScreenState extends State<AnnouncementFormScreen> {
  final _formKey = GlobalKey<FormState>();
  final _title = TextEditingController();
  final _body = TextEditingController();
  final _email = TextEditingController();
  final _phone = TextEditingController();
  String? _audience = 'STUDENTS';
  String? _category = 'EVENT';
  bool _busy = false;
  Object? _error;
  Map<String, String> _serverErrors = {};

  /// One key per form instance: a double-click or a retry after a lost response
  /// cannot create two announcements.
  late final String _idempotencyKey;

  @override
  void initState() {
    super.initState();
    _idempotencyKey = SessionScope.read(context).api.newKey('ann');
    for (final c in [_title, _body]) {
      c.addListener(() => setState(() {}));
    }
  }

  @override
  void dispose() {
    for (final c in [_title, _body, _email, _phone]) {
      c.dispose();
    }
    super.dispose();
  }

  String? _withServer(String field, String? clientError) => clientError ?? _serverErrors[field];

  void _clearServer(String field) {
    if (_serverErrors.containsKey(field)) setState(() => _serverErrors = Map.of(_serverErrors)..remove(field));
  }

  Future<void> _submit() async {
    if (_busy) return;
    setState(() {
      _serverErrors = {};
      _error = null;
    });
    if (!(_formKey.currentState?.validate() ?? false)) return;
    setState(() => _busy = true);
    try {
      final json = await SessionScope.read(context).api.post(
        '/api/announcements',
        headers: {'Idempotency-Key': _idempotencyKey},
        body: {
          'slotId': widget.slot.id,
          'title': _title.text.trim(),
          'body': _body.text.trim(),
          'audience': _audience,
          'category': _category,
          'contactEmail': _email.text.trim(),
          'contactPhone': _phone.text.trim(),
        },
      );
      final created = Announcement.fromJson(Map<String, dynamic>.from(json['item'] as Map));
      if (mounted) Navigator.of(context).pop(created);
    } on ApiException catch (e) {
      if (!mounted) return;
      if (e.kind == ApiErrorKind.validation && e.fields.isNotEmpty) {
        setState(() => _serverErrors = Map.of(e.fields));
        _formKey.currentState?.validate();
      } else if (e.code == 'SLOT_UNAVAILABLE') {
        await showDialog<void>(
          context: context,
          builder: (ctx) => AlertDialog(
            icon: const Icon(Icons.event_busy),
            title: const Text('Slot no longer available'),
            content: Text(e.message),
            actions: [TextButton(onPressed: () => Navigator.of(ctx).pop(), child: const Text('Choose another slot'))],
          ),
        );
        if (mounted) Navigator.of(context).pop();
        return;
      } else {
        setState(() => _error = e);
      }
    } catch (e) {
      if (mounted) setState(() => _error = e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final sensitive = looksSensitive(category: _category ?? '', title: _title.text, body: _body.text);
    final max = widget.channel.maxChars;
    return Scaffold(
      appBar: AppBar(title: const Text('New announcement')),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(16),
        child: MaxWidth(
          width: 720,
          child: Form(
            key: _formKey,
            autovalidateMode: AutovalidateMode.onUserInteraction,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Card(
                  child: ListTile(
                    leading: const Icon(Icons.event_note),
                    title: Text(widget.channel.name),
                    subtitle: Text('${fmtDate(widget.slot.startsAt)}, ${fmtTime(widget.slot.startsAt)} - ${fmtTime(widget.slot.endsAt)}'),
                    trailing: const StatusChip(status: 'AVAILABLE'),
                  ),
                ),
                const SizedBox(height: 16),
                TextFormField(
                  controller: _title,
                  maxLength: 80,
                  textInputAction: TextInputAction.next,
                  decoration: const InputDecoration(labelText: 'Title *', helperText: '5 to 80 characters, plain text'),
                  validator: (v) => _withServer('title', validateTitle(v)),
                  onChanged: (_) => _clearServer('title'),
                ),
                const SizedBox(height: 8),
                TextFormField(
                  controller: _body,
                  maxLength: max,
                  minLines: 3,
                  maxLines: 8,
                  decoration: InputDecoration(labelText: 'Message *', helperText: '10 to $max characters for this channel', alignLabelWithHint: true),
                  validator: (v) => _withServer('body', validateBody(v, max)),
                  onChanged: (_) => _clearServer('body'),
                ),
                const SizedBox(height: 8),
                Wrap(
                  spacing: 16,
                  runSpacing: 16,
                  children: [
                    SizedBox(
                      width: 260,
                      child: DropdownButtonFormField<String>(
                        value: _audience,
                        decoration: const InputDecoration(labelText: 'Audience *'),
                        items: [for (final a in audiences) DropdownMenuItem(value: a, child: Text(humanize(a)))],
                        onChanged: (v) => setState(() {
                          _audience = v;
                          _serverErrors.remove('audience');
                        }),
                        validator: (v) => _withServer('audience', validateRequiredChoice(v, audiences, 'audience')),
                      ),
                    ),
                    SizedBox(
                      width: 260,
                      child: DropdownButtonFormField<String>(
                        value: _category,
                        decoration: const InputDecoration(labelText: 'Category *'),
                        items: [for (final c in categories) DropdownMenuItem(value: c, child: Text(humanize(c)))],
                        onChanged: (v) => setState(() {
                          _category = v;
                          _serverErrors.remove('category');
                        }),
                        validator: (v) => _withServer('category', validateRequiredChoice(v, categories, 'category')),
                      ),
                    ),
                  ],
                ),
                if (sensitive) ...[
                  const SizedBox(height: 16),
                  Container(
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: const Color(0xFFFFF1CC),
                      borderRadius: BorderRadius.circular(8),
                    ),
                    child: const Row(
                      children: [
                        SensitiveBadge(),
                        SizedBox(width: 10),
                        Expanded(
                          child: Text(
                            'This looks like a sensitive advisory (e.g. suspensions or emergencies). '
                            'A reviewer must add an approval note before it can be published.',
                            style: TextStyle(color: Color(0xFF4A2D00)),
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
                const SizedBox(height: 24),
                Text('Contact person (only visible to reviewers; stored encrypted)', style: theme.textTheme.titleSmall),
                const SizedBox(height: 8),
                TextFormField(
                  controller: _email,
                  keyboardType: TextInputType.emailAddress,
                  autofillHints: const [AutofillHints.email],
                  decoration: const InputDecoration(labelText: 'Contact email *', hintText: 'name@example.edu'),
                  validator: (v) => _withServer('contactEmail', validateEmail(v)),
                  onChanged: (_) => _clearServer('contactEmail'),
                ),
                const SizedBox(height: 12),
                TextFormField(
                  controller: _phone,
                  keyboardType: TextInputType.phone,
                  decoration: const InputDecoration(labelText: 'Contact mobile (optional)', hintText: '09171234567'),
                  validator: (v) => _withServer('contactPhone', validatePhone(v)),
                  onChanged: (_) => _clearServer('contactPhone'),
                ),
                if (_serverErrors['slotId'] != null) ...[
                  const SizedBox(height: 16),
                  Text(_serverErrors['slotId']!, style: TextStyle(color: theme.colorScheme.error)),
                ],
                if (_error != null) ...[
                  const SizedBox(height: 16),
                  ErrorBanner(error: _error!),
                ],
                const SizedBox(height: 24),
                Row(
                  mainAxisAlignment: MainAxisAlignment.end,
                  children: [
                    TextButton(onPressed: _busy ? null : () => Navigator.of(context).pop(), child: const Text('Cancel')),
                    const SizedBox(width: 12),
                    FilledButton.icon(
                      onPressed: _busy ? null : _submit,
                      icon: _busy
                          ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
                          : const Icon(Icons.send),
                      label: Text(_busy ? 'Submitting...' : 'Submit for review'),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
