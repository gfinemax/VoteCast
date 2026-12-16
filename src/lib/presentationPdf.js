// PowerPoint is rendered once at registration. Only the static PDF is uploaded.
export async function presentationPdf(file, startPage, progress) {
    if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
        if (!(await file.slice(0,1024).text()).includes('%PDF-')) throw new Error('PDF 파일을 확인하세요.');
        return file;
    }
    if (!/\.pptx?$/i.test(file.name)) throw new Error('PPT, PPTX 또는 PDF 파일을 선택하세요.');
    progress('PowerPoint 열기…');
    let runtime, renderer, slides;
    try {
        const { exportToPdf } = await import('pptx-browser/pdf');
        if (/\.pptx$/i.test(file.name)) {
            const { PptxRenderer } = await import('pptx-browser');
            renderer = new PptxRenderer();
            await renderer.load(file);
            slides = renderer;
        } else {
            const { createPptViewer } = await import('@file-viewer/ppt');
            runtime = await createPptViewer({worker:false});
            const deck = await runtime.open(await file.arrayBuffer());
            // The PDF writer expects slide dimensions in English Metric Units.
            slides = {
                slideCount: deck.slideCount,
                slideSize: {cx:deck.width * 9525, cy:deck.height * 9525},
                async renderSlide(index,canvas,width) {
                    // The writer reads the canvas after renderSlide returns.
                    if (index>0) await deck.releaseSlide(index-1);
                    await deck.renderSlide(index,canvas,{scale:width/deck.width,pixelRatio:1});
                }
            };
        }
        if (!slides.slideCount) throw new Error('Empty deck');
        if (startPage > slides.slideCount) throw new RangeError();
        const pdf = await exportToPdf(slides, {
            width:1920,
            onProgress:(done,total)=>progress('PDF 변환 '+done+' / '+total)
        });
        return new Blob([pdf],{type:'application/pdf'});
    } catch (error) {
        if (slides?.slideCount && startPage > slides.slideCount) throw new Error('전체 '+slides.slideCount+'쪽 이내로 시작 쪽을 지정하세요.');
        throw new Error('PowerPoint 변환에 실패했습니다. 암호를 해제하거나 PDF로 내보낸 후 등록하세요.',{cause:error});
    } finally {
        renderer?.destroy();
        await runtime?.close();
    }
}
