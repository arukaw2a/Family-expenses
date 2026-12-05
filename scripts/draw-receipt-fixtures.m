#import <Foundation/Foundation.h>
#import <CoreGraphics/CoreGraphics.h>
#import <CoreText/CoreText.h>
#import <ImageIO/ImageIO.h>

int main(int argc, const char **argv) {
  @autoreleasepool {
    if (argc != 2) return 2;
    NSURL *directory = [NSURL fileURLWithPath:[NSString stringWithUTF8String:argv[1]] isDirectory:YES];
    NSData *manifest = [NSData dataWithContentsOfURL:[directory URLByAppendingPathComponent:@"expected.json"]];
    NSArray *fixtures = manifest ? [NSJSONSerialization JSONObjectWithData:manifest options:0 error:nil] : nil;
    if (!fixtures.count) return 3;
    for (NSDictionary *fixture in fixtures) {
      NSString *mode = fixture[@"mode"];
      NSArray *lines = fixture[@"text"];
      size_t width = 760;
      size_t height = [mode isEqualToString:@"cropped"] ? 302 : MAX(410, 140 + (int)lines.count * 54);
      CGColorSpaceRef space = CGColorSpaceCreateDeviceRGB();
      CGContextRef page = CGBitmapContextCreate(NULL, width, height, 8, 0, space, (CGBitmapInfo)kCGImageAlphaNoneSkipLast);
      CGColorSpaceRelease(space);
      CGFloat paper = [mode isEqualToString:@"dark"] ? .54 : .99;
      CGContextSetRGBFillColor(page,.82,.83,.81,1);
      CGContextFillRect(page,CGRectMake(0,0,width,height));
      CGContextSetRGBFillColor(page,paper,paper,[mode isEqualToString:@"bank"] ? 1 : paper-.025,1);
      CGContextFillRect(page,CGRectMake(21,18,width-42,height-36));
      for (NSUInteger i=0;i<lines.count;i++) {
        if ([mode isEqualToString:@"unreadable"]) {
          CGContextSetGrayFillColor(page,.68,1);
          CGContextFillRect(page,CGRectMake(65,height-100-i*54,400-i*25,19));
          continue;
        }
        CTFontRef font = CTFontCreateWithName(i == 0 ? CFSTR("Menlo-Bold") : CFSTR("Menlo-Regular"),i == 0 ? 34 : 24,NULL);
        CGColorRef ink = CGColorCreateGenericGray([mode isEqualToString:@"faded"] ? .53 : .12,1);
        NSDictionary *attributes = @{(__bridge NSString *)kCTFontAttributeName: (__bridge id)font,
          (__bridge NSString *)kCTForegroundColorAttributeName: (__bridge id)ink};
        NSAttributedString *text = [[NSAttributedString alloc] initWithString:lines[i] attributes:attributes];
        CTLineRef line = CTLineCreateWithAttributedString((__bridge CFAttributedStringRef)text);
        CGContextSetTextPosition(page,64,(CGFloat)height-85-(CGFloat)i*54);
        CTLineDraw(line,page);
        CFRelease(line);
        CGColorRelease(ink);
        CFRelease(font);
      }
      NSString *name = [fixture[@"name"] stringByAppendingPathExtension:@"png"];
      NSURL *file = [directory URLByAppendingPathComponent:name];
      CGImageRef image = CGBitmapContextCreateImage(page);
      CGImageDestinationRef target = CGImageDestinationCreateWithURL((__bridge CFURLRef)file,CFSTR("public.png"),1,NULL);
      CGImageDestinationAddImage(target,image,NULL);
      BOOL saved = CGImageDestinationFinalize(target);
      CFRelease(target);
      CGImageRelease(image);
      CGContextRelease(page);
      if (!saved) return 4;
    }
  }
  return 0;
}
