<img src="assets/icon.png" alt="" width="128" />

# File Viewer cho Orca

Plugin cho [Orca](https://github.com/stablyai/orca) để duyệt thư mục, xem và sắp xếp file ngay trong panel bên phải. Chạy offline, không gửi dữ liệu đi đâu.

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
- Tìm theo tên file hoặc trong nội dung cả workspace; `Ctrl/Cmd+F` để tìm trong file đang mở.
- File đang mở và cây thư mục tự tải lại khi có thay đổi trên ổ đĩa.
- `.env` và file khóa bị che cho tới khi bấm "Hiện".
- Nút ⛶ ẩn cây thư mục để file chiếm hết panel.
- "Mở trong tab" mở file trong tab lớn và chuyển Orca tới workspace chứa file đó. `.docx` và `.xlsx` dùng cùng bộ hiển thị với panel.

## Sắp xếp file

| Việc | Cách làm |
|---|---|
| Chuyển file, thư mục trong dự án | Kéo thả trong cây. Giữ chuột trên thư mục đang đóng để mở nó |
| Chép file từ ngoài vào | Kéo từ Explorer vào cây, tối đa 20 MB mỗi file |
| Dán file, thư mục hoặc ảnh chụp màn hình | Chọn chỗ dán trong cây rồi bấm `Ctrl+V` |
| Chép file, thư mục ra ngoài | Kéo nó ra khỏi panel rồi thả, hoặc chọn nó và bấm `Ctrl+C`. Sau đó bấm `Ctrl+V` ở Explorer, trình duyệt hoặc app khác |
| Đổi tên | `F2` |
| Xóa | `Delete`, file vào Thùng rác của Windows |
| Tạo file, thư mục | Nút ＋ ở đầu panel, hoặc menu chuột phải |
| Hoàn tác | `Ctrl+Z`, tối đa 50 thao tác gần nhất |

- Plugin không ghi đè: dán hoặc chép trùng tên thì tự thêm ` (2)`, chuyển hoặc đổi tên trùng thì báo lỗi.
- Hoàn tác việc tạo, dán hay chép vào sẽ đưa file đó vào Thùng rác. Đóng panel là mất danh sách hoàn tác.
- Chuyển hay đổi tên file không tự sửa các `import` trỏ tới nó.
- Không thay đổi được gì bên trong `.git`.
- Kéo ra ngoài vẫn cần bấm `Ctrl+V`, vì Orca không cho plugin thả thẳng file vào app khác. Plugin chỉ chép sẵn file vào clipboard, thay nội dung đang có ở đó.
- Chưa kéo được thư mục từ ngoài vào. Hãy chép nó ở Explorer rồi dán vào cây.
- Chỉ có trên Windows: xóa, chép ra ngoài, dán thư mục, và hoàn tác việc xóa, tạo, dán.

## Trạng thái Git trong cây thư mục

| Nhãn | Nghĩa | Hiện ở |
|---|---|---|
| `sửa` | File đã sửa, chưa commit | Repo GitHub |
| `mới` | File hoặc thư mục mới, chưa commit | Repo GitHub |
| `●` | Thư mục có thay đổi chưa commit bên trong, kể cả file bị xóa | Repo GitHub |
| `ignore`, chữ mờ | Bị ignore | Mọi repo Git |
| `⚠ vẫn theo dõi` | Khớp `.gitignore` nhưng Git vẫn theo dõi vì đã được add từ trước | Mọi repo Git |
| `⚠ chưa ignore` | File `.env` chưa được ignore, có thể bị commit nhầm | Mọi repo Git |

"Repo GitHub" là repo có remote trỏ tới GitHub. Rê chuột lên một dòng để xem chi tiết, chẳng hạn dòng nào trong `.gitignore` làm file bị ignore.

Với repo GitHub, đầu cây còn có cảnh báo đỏ liệt kê các file `.env` có thể bị lộ, kể cả file nằm trong thư mục đang đóng. Bản mẫu như `.env.example` không bị tính. Cách xử lý:

1. Thêm `.env` vào `.gitignore`.
2. Nếu Git đang theo dõi file đó, chạy `git rm --cached <file>` rồi commit. File trên máy bạn vẫn còn, nhưng người khác pull về sẽ bị xóa file này.
3. Nếu file từng được push, đổi các khóa bên trong, vì bản cũ vẫn còn trong lịch sử Git.

Vài trường hợp nhãn không đầy đủ:

- File chỉ khác kiểu xuống dòng không được tính là `sửa`.
- Thay đổi bên trong submodule không hiện. File Git LFS có thể bị báo `sửa` nhầm.
- Khi thư mục đang xem chỉ chứa các repo con, nhãn `sửa`, `mới`, `●` và cảnh báo ở đầu cây không có.
- Repo quét quá 8 giây thì hiện thông báo thay cho các nhãn đó.
- Kết quả tìm kiếm không có nhãn.
- Không tìm `.env` trong `node_modules`, `.venv`, `venv` chưa được ignore, và không xét lịch sử commit.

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

Plugin có một worker Node chạy với quyền user của bạn; Orca không sandbox worker. Worker chỉ dùng module có sẵn của Node và không gọi mạng. File chỉ bị thay đổi khi bạn thao tác trong mục [Sắp xếp file](#sắp-xếp-file). Trên Windows, [`files.mjs`](files.mjs) chạy hai chương trình có sẵn: `whoami.exe` để tìm Thùng rác của bạn, và `powershell.exe` với đoạn script cố định để đọc, ghi clipboard khi bạn dán, chép hoặc kéo file ra ngoài. Phần đọc trạng thái Git không chạy lệnh và không ghi file. Ngoài các thư mục được phép, plugin chỉ tự đọc thông tin Git của repo chứa chúng (`.git`, `.gitignore`, cấu hình Git của bạn) để biết nhánh, file bị ignore và file chưa commit. Panel bị từ chối mọi đường dẫn nằm ngoài workspace hoặc thư mục bạn đã thêm, kể cả qua symlink.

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
- `files.mjs`: chuyển, tạo file, Thùng rác và clipboard.
- `git.mjs`: đọc nhánh, `.gitignore` và index trực tiếp từ file.
- `changes.mjs`: tìm file chưa commit bằng cách so ổ đĩa, index và commit `HEAD`.
- `src/panel.js`, `src/editor.js`: giao diện panel và tab Office.
- `src/manage.js`: kéo thả, menu, phím tắt và hoàn tác.
- `src/viewers/`: mỗi loại file một bộ hiển thị, được chọn trong `src/render.js`.

Sửa trong `src/` xong phải chạy `npm run build` và commit cả `dist/` lẫn `vendor/`, vì Orca cài thẳng từ Git mà không build.

## Giấy phép

[MIT](LICENSE). Thư viện đi kèm trong `dist/` và `vendor/` giữ giấy phép riêng của chúng. Icon lấy từ [Material Icon Theme](https://github.com/material-extensions/vscode-material-icon-theme) (MIT).
