//go:build windows

package screen

import (
	"bytes"
	"encoding/base64"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/jpeg"
	"syscall"
	"unsafe"
)

var (
	user32           = syscall.NewLazyDLL("user32.dll")
	gdi32            = syscall.NewLazyDLL("gdi32.dll")
	getDesktopWindow = user32.NewProc("GetDesktopWindow")
	getDC            = user32.NewProc("GetDC")
	releaseDC        = user32.NewProc("ReleaseDC")
	getSystemMetrics = user32.NewProc("GetSystemMetrics")

	createCompatibleDC     = gdi32.NewProc("CreateCompatibleDC")
	createCompatibleBitmap = gdi32.NewProc("CreateCompatibleBitmap")
	selectObject           = gdi32.NewProc("SelectObject")
	bitBlt                 = gdi32.NewProc("BitBlt")
	getDIBits              = gdi32.NewProc("GetDIBits")
	deleteObject           = gdi32.NewProc("DeleteObject")
	deleteDC               = gdi32.NewProc("DeleteDC")
)

const (
	SM_CXSCREEN    = 0
	SM_CYSCREEN    = 1
	SRCCOPY        = 0x00CC0020
	BI_RGB         = 0
	DIB_RGB_COLORS = 0
)

type BITMAPINFOHEADER struct {
	BiSize          uint32
	BiWidth         int32
	BiHeight        int32
	BiPlanes        uint16
	BiBitCount      uint16
	BiCompression   uint32
	BiSizeImage     uint32
	BiXPelsPerMeter int32
	BiYPelsPerMeter int32
	BiClrUsed       uint32
	BiClrImportant  uint32
}

type BITMAPINFO struct {
	BmiHeader BITMAPINFOHEADER
	BmiColors [1]uint32
}

// CaptureDesktop captura el escritorio actual de Windows vía GDI
func CaptureDesktop() (string, error) {
	r1, _, _ := getSystemMetrics.Call(uintptr(SM_CXSCREEN))
	width := int(r1)
	r2, _, _ := getSystemMetrics.Call(uintptr(SM_CYSCREEN))
	height := int(r2)

	if width <= 0 || height <= 0 {
		width = 1280
		height = 720
	}

	hwnd, _, _ := getDesktopWindow.Call()
	hdc, _, _ := getDC.Call(hwnd)
	if hdc == 0 {
		return generateFallbackScreen(width, height, "Escritorio no interactivo o bloqueado")
	}
	defer releaseDC.Call(hwnd, hdc)

	memDC, _, _ := createCompatibleDC.Call(hdc)
	if memDC == 0 {
		return generateFallbackScreen(width, height, "No se pudo crear contexto de memoria GDI")
	}
	defer deleteDC.Call(memDC)

	bitmap, _, _ := createCompatibleBitmap.Call(hdc, uintptr(width), uintptr(height))
	if bitmap == 0 {
		return generateFallbackScreen(width, height, "No se pudo crear bitmap compatible")
	}
	defer deleteObject.Call(bitmap)

	oldObj, _, _ := selectObject.Call(memDC, bitmap)
	defer selectObject.Call(memDC, oldObj)

	res, _, _ := bitBlt.Call(memDC, 0, 0, uintptr(width), uintptr(height), hdc, 0, 0, uintptr(SRCCOPY))
	if res == 0 {
		return generateFallbackScreen(width, height, "Fallo al copiar imagen con BitBlt (Sesión 0 SCM)")
	}

	var bi BITMAPINFO
	bi.BmiHeader.BiSize = uint32(unsafe.Sizeof(bi.BmiHeader))
	bi.BmiHeader.BiWidth = int32(width)
	bi.BmiHeader.BiHeight = -int32(height) // Formato top-down
	bi.BmiHeader.BiPlanes = 1
	bi.BmiHeader.BiBitCount = 32
	bi.BmiHeader.BiCompression = BI_RGB

	rawBuf := make([]byte, width*height*4)
	resDIB, _, _ := getDIBits.Call(
		memDC,
		bitmap,
		0,
		uintptr(height),
		uintptr(unsafe.Pointer(&rawBuf[0])),
		uintptr(unsafe.Pointer(&bi)),
		uintptr(DIB_RGB_COLORS),
	)

	if resDIB == 0 {
		return generateFallbackScreen(width, height, "Fallo al leer bits DIB del bitmap")
	}

	img := image.NewRGBA(image.Rect(0, 0, width, height))
	// Convertir formato BGRA de Windows a RGBA de Go
	for y := 0; y < height; y++ {
		for x := 0; x < width; x++ {
			idx := (y*width + x) * 4
			b := rawBuf[idx]
			g := rawBuf[idx+1]
			r := rawBuf[idx+2]
			img.SetRGBA(x, y, color.RGBA{R: r, G: g, B: b, A: 255})
		}
	}

	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: 75}); err != nil {
		return "", err
	}

	dataURI := fmt.Sprintf("data:image/jpeg;base64,%s", base64.StdEncoding.EncodeToString(buf.Bytes()))
	return dataURI, nil
}

func generateFallbackScreen(width, height int, reason string) (string, error) {
	img := image.NewRGBA(image.Rect(0, 0, 960, 540))
	draw.Draw(img, img.Bounds(), &image.Uniform{color.RGBA{15, 23, 42, 255}}, image.Point{}, draw.Src)
	var buf bytes.Buffer
	_ = jpeg.Encode(&buf, img, &jpeg.Options{Quality: 70})
	return fmt.Sprintf("data:image/jpeg;base64,%s", base64.StdEncoding.EncodeToString(buf.Bytes())), nil
}
