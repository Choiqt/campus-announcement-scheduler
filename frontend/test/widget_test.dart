import 'package:campus_announcement_scheduler/main.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('app starts on the sign-in screen with labelled fields', (tester) async {
    await tester.pumpWidget(const CampusAnnouncementApp());
    expect(find.text('Sign in'), findsOneWidget);
    expect(find.widgetWithText(TextFormField, 'Username'), findsOneWidget);
    expect(find.widgetWithText(TextFormField, 'Password'), findsOneWidget);
  });

  testWidgets('client-side validation blocks an empty sign-in', (tester) async {
    await tester.pumpWidget(const CampusAnnouncementApp());
    await tester.tap(find.text('Sign in'));
    await tester.pump();
    expect(find.text('Enter your username.'), findsOneWidget);
    expect(find.text('Enter your password.'), findsOneWidget);
  });
}
