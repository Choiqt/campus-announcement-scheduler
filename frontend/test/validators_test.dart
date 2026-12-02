import 'package:campus_announcement_scheduler/validators.dart';
import 'package:flutter_test/flutter_test.dart';

// Run with: flutter test
// These rules must agree with the server (backend/src/services/announcements.js).
void main() {
  group('title', () {
    test('rejects too short and too long', () {
      expect(validateTitle('Hi'), isNotNull);
      expect(validateTitle('x' * 81), isNotNull);
    });
    test('rejects angle brackets', () => expect(validateTitle('Hello <b>world</b>'), isNotNull));
    test('accepts a normal title', () => expect(validateTitle('Org Fair at the Quadrangle'), isNull));
  });

  group('body', () {
    test('respects the channel limit', () {
      expect(validateBody('x' * 161, 160), isNotNull);
      expect(validateBody('x' * 160, 160), isNull);
    });
    test('requires 10 characters', () => expect(validateBody('too short', 160), isNotNull));
  });

  group('contact', () {
    test('email', () {
      expect(validateEmail('name@example.edu'), isNull);
      expect(validateEmail('not-an-email'), isNotNull);
      expect(validateEmail(''), isNotNull);
    });
    test('phone is optional but must be a PH mobile number', () {
      expect(validatePhone(''), isNull);
      expect(validatePhone('09171234567'), isNull);
      expect(validatePhone('+639171234567'), isNull);
      expect(validatePhone('0917-123-4567'), isNull);
      expect(validatePhone('12345'), isNotNull);
    });
  });

  group('sensitive detection', () {
    test('advisory category is sensitive', () {
      expect(looksSensitive(category: 'ADVISORY', title: 'Reminder', body: 'Library hours'), isTrue);
    });
    test('keywords are sensitive', () {
      expect(looksSensitive(category: 'EVENT', title: 'Classes suspended', body: 'Due to the typhoon'), isTrue);
    });
    test('normal events are not', () {
      expect(looksSensitive(category: 'EVENT', title: 'Org Fair', body: 'Join us at the Quadrangle'), isFalse);
    });
  });

  test('reason requires a minimum length', () {
    expect(validateReason('ok'), isNotNull);
    expect(validateReason('Please add the venue'), isNull);
  });
}
