# โครงสร้างโฟลเดอร์ที่เสนอ

```text
MusicPlayer/
├─ src/                     React
│  ├─ app/                  จุดเริ่มของหน้าต่างหลักและมินิเพลเยอร์
│  ├─ player/               YouTube IFrame, Zustand store, ปุ่มควบคุม
│  ├─ library/              คลัง ค้นหา และรายการแบบ virtual
│  ├─ playlists/
│  ├─ imports/              นำเข้า YouTube, CSV และหน้าตรวจ
│  ├─ inbox/                กล่อง "เพลงใหม่"
│  ├─ settings/             API key, ธีม, extension
│  ├─ theme/                token, ธีมสำเร็จรูป, ตรวจ contrast
│  ├─ character/            SVG และท่าของตัวละคร
│  └─ ui/                   ปุ่ม ช่องกรอก ไอคอน ที่ใช้ร่วมกัน
├─ src-tauri/
│  ├─ capabilities/         แยกสิทธิ์ของหน้าต่างหลักกับมินิเพลเยอร์
│  ├─ migrations/           SQL ตามลำดับ
│  └─ src/
│     ├─ db/                คำสั่ง SQL ทั้งหมดอยู่ที่นี่
│     ├─ matching/          normalize, variant, ให้คะแนน (ไม่แตะ DB หรือเครือข่าย)
│     ├─ queue.rs           ลำดับคิวและกติกาตอนอยู่ใน tray
│     ├─ youtube/           Data API, โควตา, refresh 30 วัน
│     ├─ local_audio/       เล่นไฟล์ในเครื่อง
│     ├─ receiver/          รับข้อมูลจาก extension ที่ 127.0.0.1
│     ├─ secrets.rs         Windows Credential Manager
│     ├─ windows.rs         สร้างและทำลาย webview, Referer
│     └─ tray.rs
├─ extension/               Chrome Manifest V3
└─ docs/
```

- คิวและตำแหน่งเพลงอยู่ฝั่ง Rust เพราะ webview ถูกทำลายเมื่อลง tray ส่วน Zustand เป็นเพียงสำเนาสำหรับแสดงผล
- `matching` และ `queue` ไม่พึ่ง DB หรือเครือข่าย จึงเขียน unit test ได้ตรงๆ
