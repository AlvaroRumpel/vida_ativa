import 'package:bloc_test/bloc_test.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mocktail/mocktail.dart';
import 'package:vida_ativa/features/admin/cubit/settings_cubit.dart';
import 'package:vida_ativa/features/admin/cubit/settings_state.dart';

// Firestore returns sealed generics — use Fake, not Mock
class FakeDocSnap extends Fake
    implements DocumentSnapshot<Map<String, dynamic>> {
  final Map<String, dynamic>? _data;
  FakeDocSnap(this._data);

  @override
  Map<String, dynamic>? data() => _data;
}

class _FakeDocRef extends Fake
    implements DocumentReference<Map<String, dynamic>> {
  final Map<String, dynamic>? snapData;
  final List<Map<String, dynamic>> writes;

  final bool unreadable;

  _FakeDocRef({this.snapData, required this.writes, this.unreadable = false});

  @override
  Future<DocumentSnapshot<Map<String, dynamic>>> get([GetOptions? options]) async {
    if (unreadable) throw FirebaseException(plugin: 'x', code: 'permission-denied');
    return FakeDocSnap(snapData);
  }

  @override
  Future<void> set(Map<String, dynamic> data, [SetOptions? options]) async =>
      writes.add(data);
}

class _FakeCollRef extends Fake
    implements CollectionReference<Map<String, dynamic>> {
  final Map<String, _FakeDocRef> docs;
  _FakeCollRef(this.docs);

  @override
  DocumentReference<Map<String, dynamic>> doc([String? path]) => docs[path]!;
}

class _FakeFirestore extends Fake implements FirebaseFirestore {
  final Map<String, _FakeCollRef> collections;
  _FakeFirestore(this.collections);

  @override
  CollectionReference<Map<String, dynamic>> collection(String path) =>
      collections[path]!;

  @override
  WriteBatch batch() => _FakeBatch();
}

class _FakeBatch extends Fake implements WriteBatch {
  final _pending = <void Function()>[];

  @override
  void set<T>(DocumentReference<T> document, T data, [SetOptions? options]) =>
      _pending.add(() => (document as _FakeDocRef)
          .writes
          .add(data as Map<String, dynamic>));

  @override
  Future<void> commit() async {
    for (final write in _pending) {
      write();
    }
  }
}

/// config/mercadopago throws on read, as firestore.rules denies it to everyone.
_FakeFirestore _buildFirestore({
  Map<String, dynamic>? bookingData,
  List<Map<String, dynamic>>? mpWrites,
  List<Map<String, dynamic>>? bookingWrites,
}) {
  return _FakeFirestore({
    'config': _FakeCollRef({
      'mercadopago': _FakeDocRef(writes: mpWrites ?? [], unreadable: true),
      'booking': _FakeDocRef(snapData: bookingData, writes: bookingWrites ?? []),
    }),
  });
}

void main() {
  group('SettingsCubit._loadSettings', () {
    blocTest<SettingsCubit, SettingsState>(
      'configured flags come from config/booking, without reading the keys',
      build: () => SettingsCubit(
        firestore: _buildFirestore(
          bookingData: {
            'pixEnabled': true,
            'mpAccessTokenConfigured': true,
            'mpWebhookSecretConfigured': true,
          },
        ),
      ),
      expect: () => [
        isA<SettingsLoaded>()
            .having((s) => s.isAccessTokenConfigured, 'isAccessTokenConfigured', isTrue)
            .having((s) => s.isWebhookSecretConfigured, 'isWebhookSecretConfigured', isTrue)
            .having((s) => s.pixEnabled, 'pixEnabled', isTrue),
      ],
    );

    blocTest<SettingsCubit, SettingsState>(
      'configured flags false when indicator is false',
      build: () => SettingsCubit(
        firestore: _buildFirestore(
          bookingData: {
            'pixEnabled': false,
            'mpAccessTokenConfigured': false,
            'mpWebhookSecretConfigured': false,
          },
        ),
      ),
      expect: () => [
        isA<SettingsLoaded>()
            .having((s) => s.isAccessTokenConfigured, 'isAccessTokenConfigured', isFalse)
            .having((s) => s.isWebhookSecretConfigured, 'isWebhookSecretConfigured', isFalse)
            .having((s) => s.pixEnabled, 'pixEnabled', isFalse),
      ],
    );

    blocTest<SettingsCubit, SettingsState>(
      'configured flags false when indicator is missing',
      build: () => SettingsCubit(
        firestore: _buildFirestore(
          bookingData: {'pixEnabled': true},
        ),
      ),
      expect: () => [
        isA<SettingsLoaded>()
            .having((s) => s.isAccessTokenConfigured, 'isAccessTokenConfigured', isFalse),
      ],
    );

    // Security invariant: SettingsLoaded only contains bool fields — token
    // value can never leak into Flutter state by design.
    blocTest<SettingsCubit, SettingsState>(
      'SettingsLoaded contains only bool fields — token value never in state',
      build: () => SettingsCubit(
        firestore: _buildFirestore(
          bookingData: {'pixEnabled': true},
        ),
      ),
      expect: () => [
        isA<SettingsLoaded>().having(
          (s) => [s.isAccessTokenConfigured, s.isWebhookSecretConfigured, s.pixEnabled]
              .every((v) => v is bool),
          'all fields are bools',
          isTrue,
        ),
      ],
    );
  });

  group('SettingsCubit.saveCredentials', () {
    test('writes only non-empty fields (empty webhookSecret is skipped)', () async {
      final writes = <Map<String, dynamic>>[];
      final bookingWrites = <Map<String, dynamic>>[];
      final cubit = SettingsCubit(
        firestore: _buildFirestore(
          bookingData: {'pixEnabled': true},
          mpWrites: writes,
          bookingWrites: bookingWrites,
        ),
      );
      await Future.delayed(Duration.zero); // let constructor async settle

      await cubit.saveCredentials(accessToken: 'newtoken', webhookSecret: '');

      expect(writes.length, 1);
      expect(writes.first.containsKey('accessToken'), isTrue);
      expect(writes.first.containsKey('webhookSecret'), isFalse);
      // Indicator is a flag only: no key value, no flag for the skipped field.
      expect(bookingWrites, [
        {'mpAccessTokenConfigured': true}
      ]);
    });

    test('noop — no Firestore write when both fields are empty', () async {
      final writes = <Map<String, dynamic>>[];
      final cubit = SettingsCubit(
        firestore: _buildFirestore(
          bookingData: {'pixEnabled': true},
          mpWrites: writes,
        ),
      );
      await Future.delayed(Duration.zero);

      await cubit.saveCredentials(accessToken: '', webhookSecret: '');

      expect(writes, isEmpty);
    });
  });
}
