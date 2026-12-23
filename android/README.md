# Android — автономный шашечный анализатор 0.4.1 / R2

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
- Импорт PDN, JSON и баз использует системный выбор файла (SAF).
  Экспорт PDN, SVG, JSON использует ACTION_CREATE_DOCUMENT;
  байты передаются в ограниченных порциях во временный файл. Отмена не
  считается успешным сохранением. Настройки, локальные базы и библиотека
  остаются в хранилище приложения; незаписанная текущая партия не является
  сохранённым документом.
- Проверенная база 1–3 загружается автоматически. В настройках эндшпильных
  баз кнопка «Подключить встроенную базу 4 фигур» активирует проверенный
  JSTBD201 (55 МБ распакованного объёма), уже включённый в APK. Это
  необязательная операция для экономии памяти; после перезапуска повторите.
  Другие форматы, старый решатель и обучение не входят в приложение.

## Сборка (Linux/macOS, без Gradle)

Требуются JDK 17+, Python 3.11+, ZIP, Android SDK platform 35 и build-tools
35.0.0. Установите через официальный Android SDK Manager.
Возьмите `assets/tablebases/01-endgames-4.jstb2` из
[релиза движка 0.4.1](https://github.com/go-0dboy/russian_draughts_engine/releases/tag/v0.4.1).
Подготовщик ассетов проверяет SHA-256, а затем включает файл в APK.
Создайте один постоянный тестовый ключ (не добавляйте пароль или ключ в git):

```sh
keytool -genkeypair -keystore checkers-test.jks -alias checkers-test \
  -keyalg RSA -keysize 2048 -validity 3650 -dname "CN=Checkers Analyzer Test"
export ANDROID_SDK_ROOT=/path/to/android-sdk
export DENSE4=/path/to/01-endgames-4.jstb2
export APK_KEYSTORE=/path/to/checkers-test.jks
export APK_KEY_ALIAS=checkers-test
read -rs APK_KEY_PASS; export APK_KEY_PASS
bash android/build.sh
```

Результат: `android/build/Checkers-Analyzer-0.4.1-Android-R2.apk`.
Скрипт компилирует Java и ресурсы, формирует DEX, выравнивает, подписывает
и проверяет подпись APK. Для обновлений нужна та же подпись. R2 имеет отдельный package ID `org.checkers.analyzer.js`, чтобы не затронуть первую тестовую установку. Тестовый ключ не является релизным.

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
активацию базы 4 фигур, экспорт и повторный импорт файла, поворот экрана.
До получения результата с телефона PR не объединять с main.
