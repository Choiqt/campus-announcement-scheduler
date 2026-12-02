// Client-side validation. It mirrors the server rules to give fast feedback,
// but the SERVER is authoritative: every rule here is enforced again by the API.

final RegExp _email = RegExp(r'^[^\s@<>]{1,64}@[^\s@<>]{1,190}\.[A-Za-z]{2,24}$');
final RegExp _phPhone = RegExp(r'^(\+639|09)\d{9}$');
final RegExp _angle = RegExp(r'[<>]');
final RegExp _sensitiveWords = RegExp(
  r'\b(suspen\w*|cancel\w*|emergenc\w*|evacuat\w*|lockdown|typhoon|earthquake|outbreak|closure|closed|threat\w*)\b',
  caseSensitive: false,
);

const audiences = ['ALL', 'STUDENTS', 'FACULTY', 'STAFF'];
const categories = ['ACADEMIC', 'EVENT', 'ADVISORY', 'ORGANIZATION'];

String? validateTitle(String? value) {
  final v = (value ?? '').trim();
  if (v.isEmpty) return 'Title is required.';
  if (v.length < 5 || v.length > 80) return 'Title must be 5 to 80 characters.';
  if (_angle.hasMatch(v)) return 'Angle brackets (< >) are not allowed; use plain text.';
  return null;
}

String? validateBody(String? value, int maxChars) {
  final v = (value ?? '').trim();
  if (v.isEmpty) return 'Message is required.';
  if (v.length < 10 || v.length > maxChars) return 'Message must be 10 to $maxChars characters for this channel.';
  if (_angle.hasMatch(v)) return 'Angle brackets (< >) are not allowed; use plain text.';
  return null;
}

String? validateEmail(String? value) {
  final v = (value ?? '').trim();
  if (v.isEmpty) return 'Contact email is required.';
  if (!_email.hasMatch(v)) return 'Enter a valid contact email address.';
  return null;
}

/// Optional Philippine mobile number.
String? validatePhone(String? value) {
  final v = (value ?? '').replaceAll(RegExp(r'[\s-]'), '');
  if (v.isEmpty) return null;
  if (!_phPhone.hasMatch(v)) return 'Use a mobile number like 09171234567 or +639171234567.';
  return null;
}

String? validateRequiredChoice(String? value, List<String> allowed, String label) {
  if (value == null || !allowed.contains(value)) return 'Choose the $label.';
  return null;
}

String? validateReason(String? value, {int min = 5}) {
  final v = (value ?? '').trim();
  if (v.length < min) return 'Please write at least $min characters.';
  if (v.length > 300) return 'Keep it to 300 characters or fewer.';
  return null;
}

/// Same rule the server uses to flag announcements that need an approval note.
bool looksSensitive({required String category, required String title, required String body}) =>
    category == 'ADVISORY' || _sensitiveWords.hasMatch('$title $body');
