<img src="assets/icon.png" alt="" width="128" />

# File Viewer cho Orca

Plugin cho [Orca](https://github.com/stablyai/orca) để duyệt thư mục và xem file ngay trong panel bên phải. Chỉ đọc, chạy offline, không gửi dữ liệu đi đâu.

Cần Orca desktop từ 1.4.291.

## Xem được gì

| Loại | Đuôi file | Có gì |
|---|---|---|
| Code, text | hầu hết ngôn ngữ | Tô màu, số dòng, nhảy tới dòng, đổi bảng mã |
| JSON | `.json` `.jsonc` | Nút định dạng |
| Markdown | `.md` `.mdx` | Bản đẹp và source, ảnh và link tương đối |
| PDF | `.pdf` | Zoom, chọn chữ, tìm trong cả tài liệu, mở file có mật khẩu |
| Word | `.docx` | Bảng, ảnh, tiêu đề |
| Excel | `.xlsx` | Nhiều sheet, ngày tháng, phần trăm, ô gộp |
| CSV | `.csv` `.tsv` | Lọc, sắp xếp |
| Notebook | `.ipynb` | Code, Markdown, output chữ và ảnh |
| Ảnh | `.png` `.jpg` `.gif` `.webp` `.svg` `.ico` `.bmp` `.avif` | Zoom, kích thước |
| Audio, video | `.mp3` `.wav` `.ogg` `.m4a` `.flac` `.mp4` `.webm` | Phát trực tiếp |
| File nén | `.zip` `.jar` `.war` | Danh sách nội dung |
| File nhị phân khác | | Hex 4 KB đầu |

Ngoài ra:

- Tự theo workspace đang mở trong Orca. Chuyển nhánh bằng `git checkout` thì cây thư mục và file đang xem tự đổi theo. Muốn giữ cố định một thư mục thì chọn nó trong danh sách ở đầu panel.
- Icon theo loại file và tên thư mục, giống VSCode.
- File và thư mục bị `.gitignore` hiện mờ kèm nhãn `ignore`; rê chuột để xem dòng nào trong `.gitignore` gây ra. Nhãn `⚠ vẫn theo dõi` nghĩa là khớp `.gitignore` nhưng Git vẫn theo dõi vì đã được add từ trước.
- Tìm theo tên file hoặc trong nội dung cả workspace; `Ctrl/Cmd+F` để tìm trong file đang mở.
- File đang mở và cây thư mục tự tải lại khi có thay đổi trên ổ đĩa.
- `.env` và file khóa bị che cho tới khi bấm "Hiện".
- Nút ⛶ ẩn cây thư mục để file chiếm hết panel.
- "Mở trong tab" mở file trong tab lớn và chuyển Orca tới workspace chứa file đó. `.docx` và `.xlsx` dùng cùng bộ hiển thị với panel.

## Cài đặt

```sh
orca plugin install sangnpdev/orca-file-viewing
```

Orca liệt kê các quyền plugin cần và in ra lệnh kèm `--approve <fingerprint>` để bạn duyệt. Nếu Orca báo hệ thống plugin đang tắt, bật ở **Settings → Plugins → Turn on plugins**.

### Xem thư mục ngoài workspace

Vào **Settings → Plugins → File Viewer → Thư mục thêm**, mỗi dòng một đường dẫn tuyệt đối. Thư mục trong WSL dùng dạng `\\wsl.localhost\Ubuntu\home\ten\du-an`.

## Quyền và bảo mật

| Quyền | Dùng để |
|---|---|
| `workspace:read` | Lấy danh sách workspace và đường dẫn |
| `workspace:write` | Nút "Mở trong tab": mở file và chuyển tới workspace chứa nó |
| `settings:own` | Đọc "Thư mục thêm" |

Plugin có một worker Node chạy với quyền user của bạn; Orca không sandbox worker. [`worker.mjs`](worker.mjs) và [`git.mjs`](git.mjs) chỉ dùng `node:fs/promises` và `node:path`, không chạy lệnh, không ghi file. Ngoài các thư mục được phép, plugin chỉ tự đọc thông tin Git của repo chứa chúng (`.git`, `.gitignore`, cấu hình Git của bạn) để biết nhánh và file bị ignore. Panel bị từ chối mọi đường dẫn nằm ngoài workspace hoặc thư mục bạn đã thêm, kể cả qua symlink.

## Giới hạn

- Không đọc được workspace trên SSH hoặc máy ghép nối từ xa.
- Không hỗ trợ `.doc` và `.xls` đời cũ.
- File tối đa 64 MB. File text dài hơn 5 MB chỉ hiện phần đầu.
- Tìm trong nội dung bỏ qua file trên 1 MB, file khóa và thư mục như `node_modules`. Mỗi lần tìm dừng sau 8 giây hoặc 200 kết quả.

## Phát triển

Cần Node 22 trở lên.

```sh
npm ci
npm run build
npm test
orca plugin dev watch .
```

- `worker.mjs`: đọc file, tìm kiếm, kiểm tra đường dẫn.
- `git.mjs`: đọc nhánh, `.gitignore` và index trực tiếp từ file.
- `src/panel.js`, `src/editor.js`: giao diện panel và tab Office.
- `src/viewers/`: mỗi loại file một bộ hiển thị, được chọn trong `src/render.js`.

Sửa trong `src/` xong phải chạy `npm run build` và commit cả `dist/` lẫn `vendor/`, vì Orca cài thẳng từ Git mà không build.

## Giấy phép

[MIT](LICENSE). Thư viện đi kèm trong `dist/` và `vendor/` giữ giấy phép riêng của chúng. Icon lấy từ [Material Icon Theme](https://github.com/material-extensions/vscode-material-icon-theme) (MIT).
