# حُلْمُ الطَّيَران | Dream Flight 3D

لعبة ثلاثية الأبعاد مستوحاة من حلمَين من الطفولة مدمجَين معاً داخل حي عراقي ليلي دافئ بعد المطر، مبنية باستخدام **Three.js** ونماذج ثلاثية الأبعاد مصنوعة في **Blender 4.0** ومُغلّفة بتطبيق **Android (Capacitor)** بالوضع الأفقي الكامل.

## قصة الحلمَين
1. **حلم الطيران بالسترة:** تمشي في الشارع وأنت ترتدي سترتك، ثم تفتح السحّابة وتبدأ بالركض وتمسك طرف السترة الأيمن بيدك اليمنى والطرف الأيسر بيدك اليسرى، فتبدأ بالارتفاع تدريجياً بمستوى أعمدة الإنارة ثم فوق سطوح البيوت، وتكمل تحليقك أو تهبط بهدوء متى شئت.
2. **حلم التزلج بالسرعة الفائقة:** تركض بشكل طبيعي بحذائك العادي على إسفلت الشارع العادي، لكن بعد مسافة يتحوّل الركض إلى انزلاق يشبه التزلج وتزداد سرعتك بشكل مبهر.

## تحميل اللعبة على أندرويد (APK)
يمكنك تحميل أحدث نسخة من ملف APK مباشرة من صفحة الإصدارات (Releases):

- [صفحة الإصدارات وتحميل DreamFlight.apk](https://github.com/MSA7H/dream-flight-game/releases/latest)

> **ملاحظة التثبيت:** هذا الملف هو نسخة تطوير (`debug APK`) غير موقّعة من متجر Google Play، لذا يجب تفعيل خيار **«تثبيت التطبيقات من مصادر غير معروفة»** عند تثبيته على الهاتف.

تعمل اللعبة على الهاتف **بالوضع الأفقي (Landscape) فقط** مع وضع ملء الشاشة التلقائي وإخفاء أشرطة النظام.

## التحكم

### على الهاتف (الوضع الأفقي)
- **عصا التحكم (يسار):** المشي والتوجيه. دفعها للأمام بالكامل يفعّل الركض ثم التزلج تلقائياً.
- **السحّابة (`🧥`):** فتح / إغلاق سحّابة السترة.
- **تزلج (`⚡`):** تفعيل / إيقاف وضع الركض والتزلج السريع.
- **طيران (`✦`):** مسك أطراف السترة والإقلاع / الاستمرار بالصعود.
- **هبوط (`↓`):** الهبوط التدريجي للشارع أو السطح.
- **السحب على الشاشة:** تدوير الكاميرا بحرية.
- **الأزرار العلوية:** تبديل الكاميرا (شخص ثالث / أول)، فتح السحّابة، تغيير أجواء الليل، الصوت، وملء الشاشة.

### على الحاسوب (Desktop)
| الزر | الوظيفة |
| --- | --- |
| `W A S D` | الحركة / توجيه وميلان الطيران |
| `Shift` | الركض ← التزلج فائق السرعة |
| `Z` | فتح / إغلاق سحّابة السترة |
| `Space` | مسك أطراف السترة والطيران / الصعود |
| `C` | هبوط تدريجي للشارع أو السطح |
| `V` | تبديل الكاميرا (شخص ثالث / شخص أول) |
| `M` | تغيير أجواء الليل |
| `H` | إظهار / إخفاء دليل التحكم |
| الماوس (سحب) | تدوير الكاميرا بحرية |

## البناء من المصدر (Build from source)

يتطلب المشروع Node.js 22 وJava 21 وAndroid SDK (لبناء APK).

```bash
npm ci
npm run build
npx cap sync android
cd android
./gradlew assembleDebug
```

سيتم إنشاء ملف APK في المسار:
`android/app/build/outputs/apk/debug/app-debug.apk`

كما يحتوي المستودع على سير عمل GitHub Actions (`.github/workflows/android-apk.yml`) يبني ملف `DreamFlight.apk` تلقائياً ويرفقه في GitHub Releases عند دفع وسم (tag) يبدأ بـ `v` (مثل `v1.0.0`).

---

# Dream Flight 3D

A relaxed 3D exploration game merging two childhood dreams inside a warm, rain-kissed Iraqi neighborhood at night. Built with **Three.js**, custom assets created in **Blender 4.0**, and packaged for **Android via Capacitor** in landscape fullscreen.

## The Two Dreams
1. **Jacket Flight:** Walk down the street wearing your jacket, unzip it, run, grip the left and right edges with your hands, and rise gradually past the amber streetlights and above the rooftops—land gently or keep soaring freely.
2. **Street Skating Speed:** Run normally in ordinary shoes on ordinary asphalt until your stride turns into effortless skating with exhilarating speed.

## Download APK
Download the latest Android build from the Releases page:

- [Latest Release (`DreamFlight.apk`)](https://github.com/MSA7H/dream-flight-game/releases/latest)

> **Install note:** This is a debug APK (not signed for Google Play). Enable **Install unknown apps** for your browser or file manager when installing it.

The game is designed for **landscape orientation only** (`sensorLandscape` + immersive fullscreen in the APK, and a rotate prompt in mobile browsers).

## Controls

### Mobile (Landscape)
- **Left joystick:** Walk and steer; pushing fully forward auto-runs and builds into skating.
- **Right action buttons:** **السحّابة** (zip/unzip jacket), **تزلج** (toggle fast skate/run), **هبوط** (descend), **طيران** (hold jacket & fly/climb).
- **Drag on screen:** Rotate camera freely.
- **Top pills:** Camera view (3rd / 1st person), Zipper, Night mood, Audio toggle, Fullscreen.

### Desktop
- `W A S D`: Move / steer & bank while flying
- `Shift`: Run → high-speed skating
- `Z`: Unzip / zip jacket
- `Space`: Hold jacket edges & fly / ascend
- `C`: Descend gradually
- `V`: Switch camera (3rd / 1st person)
- `M`: Cycle night mood
- `H`: Toggle controls legend
- **Mouse drag:** Rotate camera

## Build from Source

Requires Node.js 22, Java 21, and Android SDK (for APK builds).

```bash
npm ci
npm run build
npx cap sync android
cd android
./gradlew assembleDebug
```

Output APK: `android/app/build/outputs/apk/debug/app-debug.apk`.

A GitHub Actions workflow (`.github/workflows/android-apk.yml`) automatically builds `DreamFlight.apk` and attaches it to a GitHub Release when pushing a `v*` tag or triggering `workflow_dispatch`.
