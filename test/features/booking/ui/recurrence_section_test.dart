import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:vida_ativa/features/booking/cubit/booking_cubit.dart';
import 'package:vida_ativa/features/booking/ui/recurrence_section.dart';

/// Slot of each date costs its day of month, so a copied price is detected.
class _Slots extends Fake implements CollectionReference<Map<String, dynamic>> {
  @override
  Query<Map<String, dynamic>> where(
    Object field, {
    Object? isEqualTo,
    Object? isNotEqualTo,
    Object? isLessThan,
    Object? isLessThanOrEqualTo,
    Object? isGreaterThan,
    Object? isGreaterThanOrEqualTo,
    Object? arrayContains,
    Iterable<Object?>? arrayContainsAny,
    Iterable<Object?>? whereIn,
    Iterable<Object?>? whereNotIn,
    bool? isNull,
  }) =>
      _SlotQuery(isEqualTo! as String);
}

class _SlotQuery extends Fake implements Query<Map<String, dynamic>> {
  final String date;
  _SlotQuery(this.date);

  @override
  Query<Map<String, dynamic>> where(
    Object field, {
    Object? isEqualTo,
    Object? isNotEqualTo,
    Object? isLessThan,
    Object? isLessThanOrEqualTo,
    Object? isGreaterThan,
    Object? isGreaterThanOrEqualTo,
    Object? arrayContains,
    Iterable<Object?>? arrayContainsAny,
    Iterable<Object?>? whereIn,
    Iterable<Object?>? whereNotIn,
    bool? isNull,
  }) =>
      this;

  @override
  Query<Map<String, dynamic>> limit(int limit) => this;

  @override
  Future<QuerySnapshot<Map<String, dynamic>>> get([GetOptions? options]) async =>
      _SlotResult(date);
}

class _SlotResult extends Fake implements QuerySnapshot<Map<String, dynamic>> {
  final String date;
  _SlotResult(this.date);
  @override
  List<QueryDocumentSnapshot<Map<String, dynamic>>> get docs => [_Slot(date)];
}

class _Slot extends Fake
    implements QueryDocumentSnapshot<Map<String, dynamic>> {
  final String date;
  _Slot(this.date);
  @override
  String get id => 'slot-$date';
  @override
  Map<String, dynamic> data() => {'price': int.parse(date.substring(8))};
}

class _Bookings extends Fake
    implements CollectionReference<Map<String, dynamic>> {
  @override
  DocumentReference<Map<String, dynamic>> doc([String? path]) => _NoBooking();
}

class _NoBooking extends Fake
    implements DocumentReference<Map<String, dynamic>> {
  @override
  Future<DocumentSnapshot<Map<String, dynamic>>> get(
          [GetOptions? options]) async =>
      _MissingDoc();
}

class _MissingDoc extends Fake
    implements DocumentSnapshot<Map<String, dynamic>> {
  @override
  bool get exists => false;
}

class _Firestore extends Fake implements FirebaseFirestore {
  @override
  CollectionReference<Map<String, dynamic>> collection(String path) =>
      path == 'slots' ? _Slots() : _Bookings();
}

void main() {
  testWidgets('each recurring entry carries the price of its own slot',
      (tester) async {
    await initializeDateFormatting('pt_BR');
    var entries = <RecurrenceEntry>[];
    await tester.pumpWidget(MaterialApp(
      home: Scaffold(
        body: SingleChildScrollView(
          child: RecurrenceSection(
            anchorDateString: '2030-01-01',
            anchorWeekday: 2,
            startTime: '10:00',
            firestore: _Firestore(),
            onAvailableEntriesChanged: (e) => entries = e,
          ),
        ),
      ),
    ));
    await tester.pumpAndSettle();

    expect({for (final e in entries) e.dateString: e.price}, {
      '2030-01-08': 8.0,
      '2030-01-15': 15.0,
      '2030-01-22': 22.0,
      '2030-01-29': 29.0,
    });
  });
}
