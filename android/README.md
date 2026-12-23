# Android — автономный шашечный анализатор 0.4.1 / R3

Тестовый APK для ветки `integration/rd-js-0.4.1`. Интерфейс и новый движок JS не переписываются на Java: Activity организует автономный запуск в
системном Android WebView. В APK находятся все ресурсы, библиотека партий,
дебюты, JS 0.4.1, проверенные таблицы на 1–3 и 4 фигуры. Не требуются GitHub
Pages, Chrome, локальный HTTP-сервер или интернет. Нет разрешения INTERNET.
Веб-версия сохраняется.

- Android 8.0+ (API 26), рекомендуется обновлённый Android System WebView.
- Анализ идёт в отдельном module worker. Локальные файлы доступны на
  синтетическом HTTPS-origin `appassets.androidplatform.net` через
  `shouldInterceptRequest`, поэтому SubtleCrypto и обычные fetch/import
  работают без сокета. Запросы вне origin запрещены. В Android HTML убраны
  внешние шрифты и service worker. Веб-версия сохраняет service worker.
- Импорт PDN, JSON и баз партий использует системный выбор файла (SAF).
  Экспорт PDN, SVG, JSON использует ACTION_CREATE_DOCUMENT;
  байты передаются в ограниченных порциях во временный файл. Отмена не
  считается успешным сохранением. Настройки, локальные базы и библиотека
  остаются в хранилище приложения; незаписанная текущая партия не является
  сохранённым документом.
- Обе базы 1–3 и 4 фигур автоматически загружаются и проверяются
  SHA-256 в воркере до первого поиска. В настройках нет импорта,
  переключателей или отключения таблиц. APK хранит исходные байты
  (сжатие ZIP), поэтому для загрузки не требуется DecompressionStream.
  Распакованная база 4 фигур занимает 55 234 624 байта памяти воркера.
  При полном точном решении корневых ходов возвращается ответ базы
  без итеративного поиска. Вне покрытия или при недостаточном остатке
  обратимых полуходов используется основной движок.

## Сборка (Linux/macOS, без Gradle)

Требуются JDK 17+, Python 3.11+, ZIP, Android SDK platform 35 и build-tools
35.0.0. Установите через официальный Android SDK Manager.
Четырёхфигурная база из [релиза движка 0.4.1](https://github.com/go-0dboy/russian_draughts_engine/releases/tag/v0.4.1) уже в репозитории. Подготовщик ассетов распаковывает её, проверяет SHA-256 и включает в APK.
Создайте один постоянный тестовый ключ (не добавляйте пароль или ключ в git):

```sh
keytool -genkeypair -keystore checkers-test.jks -alias checkers-test \
  -keyalg RSA -keysize 2048 -validity 3650 -dname "CN=Checkers Analyzer Test"
export ANDROID_SDK_ROOT=/path/to/android-sdk
export APK_KEYSTORE=/path/to/checkers-test.jks
export APK_KEY_ALIAS=checkers-test
read -rs APK_KEY_PASS; export APK_KEY_PASS
bash android/build.sh
```

Результат: `android/build/Checkers-Analyzer-0.4.1-Android-R3.apk`.
Скрипт компилирует Java и ресурсы, формирует DEX, выравнивает, подписывает
и проверяет подпись APK. Для обновлений нужна та же подпись. R3 сохраняет package ID R2 `org.checkers.analyzer.js`, и тот же ключ подписи, поэтому обновляет R2 без удаления данных. Тестовый ключ не является релизным.

## Проверка

```sh
npm ci
npm test
npx playwright-core install chromium --only-shell
node tests/android-assets.mjs android/build/stage/web
npm run test:browser
```

Android-assets тестирует точные ресурсы APK на синтетическом HTTPS-origin
в мобильной раскладке с заблокированным внешним интернетом и моделью
Android-моста: анализ, PDN, двоичный и текстовый экспорт, отмена сохранения,
проверенную четырёхфигурную базу. Это браузерная проверка, а не имитация
Android API или физическая проверка APK. Подпись проверяется apksigner.
На телефоне проверить запуск в авиарежиме, загрузку PDN, подсказки,
автоматический ответ базы 4 фигур с 0 узлов, экспорт и повторный импорт файла, поворот экрана.
До получения результата с телефона PR не объединять с main.
