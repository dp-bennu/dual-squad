# DUAL SQUAD — Game Arcade Tổ Đội 1–10 Điện Thoại

Trò chơi bắn tàu Arcade phối hợp tổ đội lấy cảm hứng từ chế độ **Defend** của **DUAL** (`com.Seabaa.Dual`), chạy trực tiếp trên trình duyệt điện thoại, hỗ trợ **1 đến 10 máy** kết nối đồng thời với hệ thống độ khó động theo số lượng máy.

## Chơi ngay trên link Web công khai (Deploy miễn phí 1-click)

Bấm nút bên dưới để triển khai lên **Render** (gói miễn phí, tự tạo link `https://...` kèm hỗ trợ WebSocket & cảm biến Nghiêng máy trên iOS/Android):

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/dp-bennu/dual-squad)

Sau khi Render chạy xong, mở link `https://...` trên điện thoại chủ phòng → bấm **TẠO PHÒNG WI-FI** → tối đa 9 điện thoại khác quét **mã QR** trên màn hình để vào đội ngay.

## Hoặc chạy trực tiếp trên Wi-Fi LAN (độ trễ thấp nhất)

```bash
npm install
npm start
```

- Mở địa chỉ LAN in trên terminal (dạng `http://192.168.x.x:3000`) trên điện thoại chủ phòng để tạo mã QR cho các máy khác cùng Wi-Fi quét vào.
- Chế độ giả lập nhiều điện thoại ngay trên 1 trình duyệt: `/sim`.
- Chạy kiểm thử tự động: `npm test`.

## Chiến trường chung & Điều khiển tối giản

- **Chung màn hình, chung quái (1–10 máy):** Tất cả thành viên bay trên cùng một chiến trường đồng bộ theo thời gian thực để phối hợp tập trung hỏa lực, phá **Điệp viên khóa màu**, hạ **Boss** và ghi điểm **Yểm trợ đồng đội (+25%)** khi bắn cứu địch áp sát đồng đội.
- **Tự động bắn & Nghiêng máy:** Tàu luôn tự động khai hỏa thẳng phía trước (`0°`), trên điện thoại chỉ cần nghiêng máy để lách đạn và chọn vị trí (có nút `CÂN BẰNG` để đặt lại góc cầm máy).

## Hệ thống Độ Khó Động (1 → 10 Máy)

| Số máy | Cấp độ | Máu Lõi Đội | Máu Địch (W1) | Số Địch W1 | Điệp viên khóa màu | Chu kỳ Boss |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| **1 máy** | `SOLO` | 100 | ×1.00 | 7 | 0% | Mỗi 5 Wave |
| **2–3 máy** | `DUO / TRIO` | 135–170 | ×1.18–1.36 | 13–18 | 8%–11% | Mỗi 5 Wave |
| **4–5 máy** | `SQUAD` | 205–240 | ×1.54–1.72 | 23–28 | 13%–16% | Mỗi 4 Wave |
| **6–7 máy** | `PLATOON` | 275–310 | ×1.90–2.08 | 33–38 | 18%–21% | Mỗi 4 Wave |
| **8–10 máy** | `ARMADA` | 345–415 | ×2.26–2.62 | 42–51 | 23%–28% | Mỗi 4 Wave |
